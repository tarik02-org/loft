use std::collections::HashMap;
use std::sync::Arc;

use tokio::io::{AsyncReadExt, AsyncWriteExt, split};
use tokio::sync::{Semaphore, mpsc, oneshot, watch};
use tokio_tungstenite::tungstenite::Message;

use crate::link::config::Config;
use crate::link::keeper::Keeper;
use crate::link::words::{Closed, ProgramWord, ServerWord, WINDOW, framed};

use super::wire::message;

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
pub(super) struct PortEnd {
    pub(super) says: mpsc::UnboundedReceiver<Option<Vec<u8>>>,
    pub(super) room: Arc<Semaphore>,
    /// Loft has closed it, and hears nothing more of it.
    pub(super) gone: oneshot::Receiver<()>,
}

/// The channels that Loft has opened, by their numbers.
#[derive(Default)]
pub(super) struct Channels(HashMap<u32, Channel>);

impl Channels {
    pub(super) fn open_pi_env(&mut self, id: u32) -> mpsc::Receiver<Vec<u8>> {
        let (send, bytes) = mpsc::channel(32);
        self.insert(id, Channel::PiEnv(send));
        bytes
    }

    pub(super) fn open_port(&mut self, id: u32) -> PortEnd {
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
    pub(super) async fn pass(&self, id: u32, bytes: &[u8]) {
        match self.0.get(&id) {
            Some(Channel::PiEnv(channel)) => _ = channel.send(bytes.to_vec()).await,
            Some(Channel::Port { said, .. }) => _ = said.send(Some(bytes.to_vec())),
            None => {}
        }
    }

    /// Loft has said all.
    pub(super) fn end(&self, id: u32) {
        if let Some(Channel::Port { said, .. }) = self.0.get(&id) {
            let _ = said.send(None);
        }
    }

    /// Loft has taken so many bytes, so as many more may be sent.
    pub(super) fn make_room(&self, id: u32, bytes: u32) {
        if let Some(Channel::Port { room, .. }) = self.0.get(&id) {
            room.add_permits(bytes as usize);
        }
    }

    pub(super) fn close(&mut self, id: u32) {
        self.0.remove(&id);
    }
}

/// The pi-env that Loft asks for.
pub(super) struct Wanted {
    pub(super) program: String,
    pub(super) token: String,
    pub(super) beside: bool,
}

/// Until one side ends it. With a reason if it is this one that does not let it go on.
pub(super) async fn channel(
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
pub(super) async fn reach(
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
