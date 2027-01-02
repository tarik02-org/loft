//! Calls Loft, and answers with machines that are only names. A program in them prints its arguments, and then what it
//! is sent; a port sends back what comes.

use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use loft_microsandbox::calls::{Word, stay};
use loft_microsandbox::protocol::*;
use loft_microsandbox::window::Window;
use loft_resident::key::{Answer, Keys, Next};
use loft_resident::loft::Loft;
use loft_rpc::{Bytes, Items};
use tokio::sync::{mpsc, oneshot};

type Answered<T = ()> = Result<T, MachineProblemEncoded>;

/// Some bytes, and whom to tell that they were taken.
type Sent = (Bytes, oneshot::Sender<()>);
/// Where to send to it, until Loft says that nothing more comes.
type Stream = (Option<mpsc::UnboundedSender<Sent>>, Arc<Window>);

/// Of one connection. The machines are the same for all.
struct StandIn {
    keys: Mutex<Keys>,
    loft: Loft,
    words: mpsc::UnboundedSender<Word>,
    machines: Arc<Mutex<BTreeMap<String, Machine>>>,
    streams: Mutex<HashMap<String, Stream>>,
}

fn held<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

fn missing(what: impl ToString) -> MachineProblemEncoded {
    MachineProblemEncoded::new(Reason::Missing, what)
}

/// What Loft sends to a stream, for as long as somebody reads from it.
struct Input<'a> {
    host: &'a StandIn,
    stream: StreamId,
    sent: mpsc::UnboundedReceiver<Sent>,
    window: Arc<Window>,
}

impl Drop for Input<'_> {
    fn drop(&mut self) {
        held(&self.host.streams).remove(self.stream.as_str());
    }
}

impl StandIn {
    fn input(&self, id: &MachineId, stream: StreamId) -> Answered<Input<'_>> {
        held(&self.machines)
            .get(id.as_str())
            .ok_or_else(|| missing("There is no such machine"))?;
        let (sender, sent) = mpsc::unbounded_channel();
        let window = Arc::new(Window::default());
        held(&self.streams).insert(stream.to_string(), (Some(sender), window.clone()));
        Ok(Input {
            host: self,
            stream,
            sent,
            window,
        })
    }

    fn becomes(&self, id: MachineId, state: MachineState) -> Answered {
        let mut machines = held(&self.machines);
        let machine = machines
            .get_mut(id.as_str())
            .ok_or_else(|| missing("There is no such machine"))?;
        machine.state = state;
        Ok(())
    }
}

fn unavailable(why: impl ToString) -> MachineProblemEncoded {
    MachineProblemEncoded::new(Reason::Unavailable, why)
}

fn told(Next { key, signature, former }: Next) -> NextKey {
    NextKey { key, signature, former }
}

impl Rpcs for StandIn {
    async fn hello(&self, HelloParams { server, challenge }: HelloParams) -> Result<Program, HelloError> {
        let keys = held(&self.keys);
        let Answer { signature, next } = keys.answer("loft-microsandbox 1", &self.loft.signed(), &server, &challenge);
        Ok(Program {
            protocol: 1,
            version: "stand-in".into(),
            name: "a server".into(),
            arch: std::env::consts::ARCH.into(),
            system: "linux".into(),
            key: keys.public(),
            signature,
            invitation: std::env::args().nth(2),
            has_runtime: true,
            problem: None,
            next: next.map(told),
            wants_new_key: keys.is_due(),
            resizes: true,
            updates: true,
            usual: None,
            not_updated: None,
        })
    }

    async fn next_key(&self, NextKeyParams { server, challenge }: NextKeyParams) -> Answered<NextKey> {
        let mut keys = held(&self.keys);
        keys.make_next().map_err(unavailable)?;
        let answer = keys.answer("loft-microsandbox 1", &self.loft.signed(), &server, &challenge);
        answer.next.map(told).ok_or_else(|| missing("There is no next key"))
    }

    async fn key_taken(&self, KeyTakenParams { key }: KeyTakenParams) -> Answered {
        held(&self.keys).taken(&key).map_err(unavailable)
    }

    async fn welcome(&self) -> Result<(), WelcomeError> {
        let _ = self.words.send(Word::Welcome);
        Ok(())
    }

    async fn refuse(&self, RefuseParams { why }: RefuseParams) -> Result<(), RefuseError> {
        let _ = self.words.send(Word::Refused(why));
        Ok(())
    }

    async fn another(&self) -> Result<(), AnotherError> {
        let _ = self.words.send(Word::Another);
        Ok(())
    }

    async fn update(
        &self,
        UpdateParams {
            file,
            sha256,
            signature,
        }: UpdateParams,
    ) -> Answered {
        let what = format!("{file} {sha256} {signature}");
        Err(MachineProblemEncoded::new(Reason::Refused, what))
    }

    async fn leave(&self) -> Answered {
        std::process::exit(0)
    }

    async fn list(&self) -> Answered<Having> {
        Ok(Having {
            machines: held(&self.machines).values().cloned().collect(),
            trouble: None,
        })
    }

    async fn limits(&self, _: Together) -> Result<(), LimitsError> {
        Ok(())
    }

    async fn vitals(&self) -> Result<Vitals, VitalsError> {
        Ok(Vitals {
            system: "Linux".into(),
            started_at: None,
            processor: Processor { used: 0.25, threads: 8 },
            load: None,
            memory: Memory { used: 1.0, size: 4.0 },
            disks: Vec::new(),
        })
    }

    async fn create(&self, NewMachine { id, image, access, .. }: NewMachine) -> Answered {
        if image == "private"
            && access.is_none_or(|RegistryAccess { user, token }| (user, token.0) != ("kim".into(), "right".into()))
        {
            return Err(MachineProblemEncoded::new(
                Reason::Denied,
                "The registry does not give it",
            ));
        }
        if image == "nobody-has-it" {
            return Err(MachineProblemEncoded::new(Reason::Refused, "There is no such image"));
        }
        let machine = Machine {
            id: id.clone(),
            state: MachineState::Awake,
            takes: None,
            to_wake: None,
        };
        held(&self.machines).insert(id.to_string(), machine);
        Ok(())
    }

    async fn wake(&self, WakeParams { id }: WakeParams) -> Answered {
        self.becomes(id, MachineState::Awake)
    }

    async fn sleep(&self, SleepParams { id }: SleepParams) -> Answered<Kept> {
        self.becomes(id, MachineState::Asleep).map(|()| Kept::Programs)
    }

    /// More memory is there only once it was started anew.
    async fn resize(&self, ResizeParams { memory_mb, .. }: ResizeParams) -> Answered<Cost> {
        Ok(memory_mb.map_or(Cost::Live, |_| Cost::Restart))
    }

    async fn destroy(&self, DestroyParams { id }: DestroyParams) -> Answered {
        held(&self.machines)
            .remove(id.as_str())
            .ok_or_else(|| missing("There is no such machine"))?;
        Ok(())
    }

    async fn run(&self, RunParams { id, stream, argv }: RunParams, mut items: Items<Printed>) -> Answered {
        let mut input = self.input(&id, stream)?;
        items.send(Printed::Started).await;
        items
            .send(Printed::Stdout {
                bytes: Bytes::from(argv.join(" ").into_bytes()),
            })
            .await;
        while let Some((bytes, taken)) = input.sent.recv().await {
            input.window.take(bytes.len()).await;
            let _ = taken.send(());
            items.push(Printed::Stdout { bytes }).await;
        }
        items.send(Printed::Ended { code: 0 }).await;
        Ok(())
    }

    async fn connect(&self, ConnectParams { id, stream, port }: ConnectParams, mut items: Items<Received>) -> Answered {
        let mut input = self.input(&id, stream)?;
        if port == 1 {
            return Err(MachineProblemEncoded::new(Reason::Refused, "Nobody listens there"));
        }
        items.send(Received::Connected).await;
        while let Some((bytes, taken)) = input.sent.recv().await {
            input.window.take(bytes.len()).await;
            let _ = taken.send(());
            items.push(Received::Bytes(bytes)).await;
        }
        Ok(())
    }

    async fn reach(&self, params: ReachParams, mut items: Items<Received>) -> Answered {
        let ReachParams { id, stream, host, port } = params;
        let mut input = self.input(&id, stream)?;
        if port == 1 {
            return Err(MachineProblemEncoded::new(Reason::Refused, "Nobody listens there"));
        }
        items.send(Received::Connected).await;
        // It says where it was asked to go, and then what it hears.
        items
            .push(Received::Bytes(Bytes::from(format!("{host}:{port} ").into_bytes())))
            .await;
        while let Some((bytes, taken)) = input.sent.recv().await {
            input.window.take(bytes.len()).await;
            let _ = taken.send(());
            items.push(Received::Bytes(bytes)).await;
        }
        Ok(())
    }

    async fn send(&self, SendParams { stream, bytes }: SendParams) -> Answered {
        let gone = || missing("Nobody reads from it");
        let (taken, is_taken) = oneshot::channel();
        // It is in its place before this waits for the first time, so all keep their order.
        match held(&self.streams).get(stream.as_str()) {
            Some((Some(sender), _)) => sender.send((bytes, taken)).map_err(|_| gone())?,
            _ => return Err(gone()),
        }
        is_taken.await.map_err(|_| gone())
    }

    async fn taken(&self, TakenParams { stream, bytes }: TakenParams) -> Result<(), TakenError> {
        if let Some((_, window)) = held(&self.streams).get(stream.as_str()) {
            window.taken(bytes);
        }
        Ok(())
    }

    async fn end(&self, EndParams { stream }: EndParams) -> Answered {
        let mut streams = held(&self.streams);
        let (sender, _) = streams
            .get_mut(stream.as_str())
            .ok_or_else(|| missing("Nobody reads from it"))?;
        *sender = None;
        Ok(())
    }
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let loft = Loft {
        address: std::env::args().nth(1).ok_or("Say where Loft is")?,
        pin: std::env::args().nth(3),
    };
    // The same each time, for who starts it again.
    let key = std::env::temp_dir().join("loft-stand-in.key");
    let machines = Arc::default();
    let (words, heard) = mpsc::unbounded_channel();
    let answers = move |loft: Loft| StandIn {
        // By which nothing is kept from anybody.
        keys: Mutex::new(Keys::of(&key).unwrap_or_else(|_| std::process::exit(1))),
        loft,
        words: words.clone(),
        machines: Arc::clone(&machines),
        streams: Mutex::default(),
    };
    stay(loft, answers, heard).await;
    Ok(())
}
