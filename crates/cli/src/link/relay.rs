//! Calls Loft and passes bytes between it and what is in the sandbox. Loft never calls this computer, so it may be behind
//! any router.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::Duration;

use futures_util::{Sink, SinkExt, Stream, StreamExt};
use loft_resident::call::{PATIENCE, Tries, call};
use loft_resident::key::code;
use loft_resident::problem::{Problem, Result};
use loft_resident::vitals::{Named, home, measure};
use tokio::io::{AsyncReadExt, AsyncWriteExt, split};
use tokio::sync::{Semaphore, mpsc, oneshot, watch};
use tokio::time::{MissedTickBehavior, interval, sleep, timeout};
use tokio_tungstenite::tungstenite::{Error, Message};

use crate::link::config::{Access, By, Config};
use crate::link::keeper::{Keeper, Link, State};
use crate::link::system;
use crate::link::words::{
    Able, Asked, Closed, FILE, ProgramWord, Refusal, ServerWord, WINDOW, framed, hello, next_key, unframed,
};
use crate::update;

const PATH: &str = "/api/link";
const BEAT: Duration = Duration::from_secs(5);
/// So long without a word from the server, not even an answer to a beat, and the connection is taken for dead.
const SILENCE: Duration = Duration::from_secs(15);
const PROGRAM_SIZE: u64 = 64 * 1024 * 1024;

type Said = std::result::Result<Message, Error>;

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

/// What of Loft goes to one channel.
enum Channel {
    PiEnv(mpsc::Sender<Vec<u8>>),
    Port {
        /// Nothing stands for the end of what Loft has to say. Loft keeps to the window, so this holds no more than that.
        said: mpsc::UnboundedSender<Option<Vec<u8>>>,
        /// How many bytes may be sent to Loft.
        room: Arc<Semaphore>,
        /// Goes with the channel, which ends what was done for it.
        _held: oneshot::Sender<()>,
    },
}

/// The other end of a channel to a port.
struct PortEnd {
    says: mpsc::UnboundedReceiver<Option<Vec<u8>>>,
    room: Arc<Semaphore>,
    /// Loft has closed it, and hears nothing more of it.
    gone: oneshot::Receiver<()>,
}

/// The channels that Loft has opened, by their numbers.
#[derive(Default)]
struct Channels(HashMap<u32, Channel>);

impl Channels {
    fn open_pi_env(&mut self, id: u32) -> mpsc::Receiver<Vec<u8>> {
        let (send, bytes) = mpsc::channel(32);
        self.insert(id, Channel::PiEnv(send));
        bytes
    }

    fn open_port(&mut self, id: u32) -> PortEnd {
        let (said, says) = mpsc::unbounded_channel();
        let (held, gone) = oneshot::channel();
        let room = Arc::new(Semaphore::new(WINDOW as usize));
        let end = PortEnd {
            says,
            room: room.clone(),
            gone,
        };
        self.insert(
            id,
            Channel::Port {
                said,
                room,
                _held: held,
            },
        );
        end
    }

    /// With those that have ended here taken out.
    fn insert(&mut self, id: u32, channel: Channel) {
        self.0.retain(|_, channel| match channel {
            Channel::PiEnv(bytes) => !bytes.is_closed(),
            Channel::Port { said, .. } => !said.is_closed(),
        });
        self.0.insert(id, channel);
    }

    /// One that has ended here may still have some on the way.
    async fn pass(&self, id: u32, bytes: &[u8]) {
        match self.0.get(&id) {
            Some(Channel::PiEnv(channel)) => _ = channel.send(bytes.to_vec()).await,
            Some(Channel::Port { said, .. }) => _ = said.send(Some(bytes.to_vec())),
            None => {}
        }
    }

    /// Loft has said all.
    fn end(&self, id: u32) {
        if let Some(Channel::Port { said, .. }) = self.0.get(&id) {
            let _ = said.send(None);
        }
    }

    /// Loft has taken so many bytes, so as many more may be sent.
    fn make_room(&self, id: u32, bytes: u32) {
        if let Some(Channel::Port { room, .. }) = self.0.get(&id) {
            room.add_permits(bytes as usize);
        }
    }

    fn close(&mut self, id: u32) {
        self.0.remove(&id);
    }
}

/// A program that Loft wants to have in the place of this one.
struct Newer {
    sha256: String,
    signature: String,
}

/// A program that Loft is sending.
struct Coming {
    sha256: String,
    size: u64,
    got: Vec<u8>,
}

/// The programs that this computer has asked Loft for, one of which may be on its way.
struct Programs {
    asked: HashSet<String>,
    coming: Option<Coming>,
    newer: Option<Newer>,
    /// Told whenever one has come, with its hash if it could not be kept.
    came: watch::Sender<Option<String>>,
}

impl Programs {
    fn new() -> Self {
        Self {
            asked: HashSet::new(),
            coming: None,
            newer: None,
            came: watch::channel(None).0,
        }
    }

    /// Whether Loft is to be asked for it now.
    fn lacks(&mut self, keeper: &Keeper, sha256: &str) -> bool {
        !keeper.has(sha256) && self.asked.insert(sha256.to_owned())
    }

    fn begin(&mut self, sha256: String, size: u64) -> Result<()> {
        if !self.asked.contains(&sha256) || size == 0 || size > PROGRAM_SIZE {
            return Err(Problem::said("Loft sent a file that wasn't requested"));
        }
        self.coming = Some(Coming {
            sha256,
            size,
            got: Vec::new(),
        });
        Ok(())
    }

    /// Takes the next bytes, and keeps the program once it is whole. One that is to be in the place of this one is handed on.
    fn take(&mut self, keeper: &Keeper, bytes: &[u8]) -> Result<Option<(Newer, Vec<u8>)>> {
        let Some(coming) = &mut self.coming else {
            return Ok(None);
        };
        coming.got.extend_from_slice(bytes);
        let size = coming.got.len() as u64;
        if size > coming.size {
            return Err(Problem::said("Loft sent more data than announced"));
        }
        if size == coming.size
            && let Some(Coming { sha256, got, .. }) = self.coming.take()
        {
            self.asked.remove(&sha256);
            if let Some(newer) = self.newer.take_if(|newer| newer.sha256 == sha256) {
                return Ok(Some((newer, got)));
            }
            let kept = keeper.keep(&sha256, &got);
            keeper.tell(|state| state.trouble = kept.as_ref().err().map(Problem::to_string));
            self.came.send_replace(kept.err().map(|_| sha256));
        }
        Ok(None)
    }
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

/// If all goes well this process ends, and the next one says its version as it calls.
async fn renew(keeper: Arc<Keeper>, Newer { sha256, signature }: Newer, bytes: Vec<u8>, words: mpsc::Sender<Message>) {
    let taken = update::take_signed(&keeper.place, &bytes, &sha256, &signature).await;
    if let Err(problem) = taken
        && let Ok(word) = message(&ProgramWord::NotUpdated {
            reason: problem.to_string(),
        })
    {
        let _ = words.send(word).await;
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

/// The pi-env that Loft asks for.
struct Wanted {
    program: String,
    token: String,
    beside: bool,
}

/// Until one side ends it. With a reason if it is this one that does not let it go on.
async fn channel(
    keeper: &Keeper,
    id: u32,
    Wanted { program, token, beside }: &Wanted,
    mut bytes: mpsc::Receiver<Vec<u8>>,
    words: &mpsc::Sender<Message>,
    mut comes: watch::Receiver<Option<String>>,
) -> std::result::Result<(), Closed> {
    while !keeper.has(program) {
        comes.changed().await.map_err(|_| Closed::Trouble)?;
        if comes.borrow_and_update().as_deref() == Some(program) {
            return Err(Closed::Trouble);
        }
    }
    let mut state = keeper.state.subscribe();
    let Config { rules, tickets, .. } = keeper.config();
    let (mut from, mut to) = split(if *beside {
        keeper.open_beside(program, token)?
    } else {
        keeper.open(program, token).await?
    });
    // What reads beside the sandbox is of one moment: the next one has what was given since, and not what was taken.
    let is_over = |config: &Config| *beside && (config.rules.folders != rules.folders || config.tickets != tickets);
    let up = async {
        let mut some = vec![0; 64 * 1024];
        while let Ok(size @ 1..) = from.read(&mut some).await {
            if words.send(Message::binary(framed(id, &some[..size]))).await.is_err() {
                return;
            }
        }
    };
    let down = async {
        while let Some(some) = bytes.recv().await {
            if to.write_all(&some).await.is_err() {
                return;
            }
        }
    };
    tokio::select! {
        () = up => Ok(()),
        () = down => Ok(()),
        _ = state.wait_for(|state| state.config.paused.is_some() || is_over(&state.config)) => {
            if keeper.config().paused.is_some() { Err(Closed::Paused) } else { Ok(()) }
        }
    }
}

/// Until both sides have said all. If it breaks off before that, with the reason if there is one.
async fn reach(
    keeper: &Keeper,
    id: u32,
    wanted: ServerWord,
    mut says: mpsc::UnboundedReceiver<Option<Vec<u8>>>,
    room: &Semaphore,
    words: &mpsc::Sender<Message>,
) -> std::result::Result<(), Option<Closed>> {
    // What was begun goes on.
    if keeper.config().paused.is_some() {
        return Err(Some(Closed::Paused));
    }
    let reached = match wanted {
        ServerWord::Port { port, .. } => keeper.reach(port).await?,
        ServerWord::Reach { host, port, .. } => keeper.reach_out(&host, port).await?,
        _ => return Err(None),
    };
    let (mut from, mut to) = split(reached);
    let say = async |word| {
        let word = message(&word).map_err(|_| None)?;
        words.send(word).await.map_err(|_| None)
    };
    say(ProgramWord::Opened { id }).await?;
    let up = async {
        let mut some = vec![0; 64 * 1024];
        loop {
            let size = from.read(&mut some).await.map_err(|_| None)?;
            if size == 0 {
                return say(ProgramWord::Ended { id }).await;
            }
            room.acquire_many(size as u32).await.map_err(|_| None)?.forget();
            let bytes = Message::binary(framed(id, &some[..size]));
            words.send(bytes).await.map_err(|_| None)?;
        }
    };
    let down = async {
        let mut taken = 0;
        while let Some(Some(some)) = says.recv().await {
            // Who does not read any more may still have something to say.
            let _ = to.write_all(&some).await;
            taken += some.len() as u32;
            // Not for each few bytes, and long before Loft has to wait.
            if taken >= WINDOW / 4 {
                say(ProgramWord::Taken { id, bytes: taken }).await?;
                taken = 0;
            }
        }
        let _ = to.shutdown().await;
        Ok(())
    };
    tokio::try_join!(up, down).map(|_| ())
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

enum Heard {
    Word(ServerWord),
    Bytes(Vec<u8>),
}

async fn next(from: &mut (impl Stream<Item = Said> + Unpin)) -> Result<Heard> {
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

async fn next_word(from: &mut (impl Stream<Item = Said> + Unpin)) -> Result<ServerWord> {
    loop {
        if let Heard::Word(word) = next(from).await? {
            return Ok(word);
        }
    }
}

fn message(word: &ProgramWord) -> Result<Message> {
    Ok(Message::text(serde_json::to_string(word)?))
}

async fn say(to: &mut (impl Sink<Message, Error = Error> + Unpin), word: &ProgramWord) -> Result<()> {
    to.send(message(word)?).await.map_err(lost)
}

fn lost(error: Error) -> Problem {
    Problem::said(format!("The connection was lost: {error}"))
}
