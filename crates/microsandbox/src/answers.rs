//! What Loft asks, and what it reads from and writes to: programs in machines, and their ports.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use futures_util::FutureExt;
use loft_resident::key::{Answer, Keys, Next};
use loft_resident::loft::Loft;
use loft_resident::vitals;
use loft_rpc::{Bytes, Items};
use microsandbox::sandbox::exec::{ExecControl, ExecEvent, ExecSink};
use microsandbox::{AgentClient, AgentClientError, Sandbox};
use microsandbox_protocol::message::MessageType;
use microsandbox_protocol::tcp::{TcpClose, TcpConnect, TcpData, TcpEof, TcpFailed};
use tokio::sync::mpsc;

use crate::calls::Word;
use crate::folders::Folders;
use crate::library::{Change, Microsandbox, Result, fitting, missing, refused, unavailable};
use crate::machines::{Machines, May, name_of};
use crate::protocol::{MachineProblemEncoded as Problem, *};
use crate::runtime;
use crate::system;
use crate::update;
use crate::window::{PIECE, Window};

/// `PROTOCOL` in `ProgramRpcs.ts`.
const PROTOCOL: i64 = 1;

/// By which Loft knows this server.
pub struct Identity {
    pub keys: Mutex<Keys>,
    pub invitation: Option<String>,
    pub version: &'static str,
    /// Whether `msb` is there.
    pub has_runtime: bool,
    /// Its folder, with this program in it.
    pub home: PathBuf,
    /// Whether a service starts it, and by that a newer one in its place.
    pub is_service: bool,
}

/// Something in a machine that Loft reads from.
struct Stream {
    input: Input,
    /// What is written goes there in its order.
    turn: tokio::sync::Mutex<()>,
    window: Window,
}

enum Input {
    Program(ExecSink),
    Port(Box<AgentClient>, u32),
}

/// Of one connection. The machines are the same for all.
pub struct Answers {
    machines: Arc<Machines<Microsandbox>>,
    identity: Arc<Identity>,
    loft: Loft,
    words: mpsc::UnboundedSender<Word>,
    streams: Mutex<HashMap<String, Arc<Stream>>>,
}

/// Ends with whoever reads it.
struct Reading<'a> {
    answers: &'a Answers,
    id: StreamId,
    stream: Arc<Stream>,
    program: Option<ExecControl>,
}

impl Drop for Reading<'_> {
    fn drop(&mut self) {
        self.answers.streams().remove(self.id.as_str());
        let (stream, program) = (self.stream.clone(), self.program.take());
        tokio::spawn(async move {
            // It may have ended by itself, or with its machine.
            if let Some(program) = program {
                let _ = program.kill().await;
            }
            if let Input::Port(client, id) = &stream.input {
                let _ = client.send(*id, MessageType::TcpClose, &TcpClose {}).await;
                client.forget_stream(*id).await;
            }
        });
    }
}

fn cut_off(_: AgentClientError) -> Problem {
    unavailable("The sandbox isn't responding")
}

impl Answers {
    pub fn new(
        machines: Arc<Machines<Microsandbox>>,
        identity: Arc<Identity>,
        loft: Loft,
        words: mpsc::UnboundedSender<Word>,
    ) -> Self {
        Self {
            machines,
            identity,
            loft,
            words,
            streams: Mutex::default(),
        }
    }

    fn streams(&self) -> MutexGuard<'_, HashMap<String, Arc<Stream>>> {
        self.streams.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn stream(&self, id: &StreamId) -> Result<Arc<Stream>> {
        self.streams()
            .get(id.as_str())
            .cloned()
            .ok_or_else(|| missing("Nobody reads from it any more"))
    }

    fn reading(&self, id: StreamId, input: Input, program: Option<ExecControl>) -> Reading<'_> {
        let stream = Arc::new(Stream {
            input,
            turn: tokio::sync::Mutex::default(),
            window: Window::default(),
        });
        self.streams().insert(id.to_string(), stream.clone());
        Reading {
            answers: self,
            id,
            stream,
            program,
        }
    }

    /// Never held while something is waited for.
    fn keys(&self) -> MutexGuard<'_, Keys> {
        self.identity.keys.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn answer(&self, keys: &Keys, server: &str, challenge: &str) -> Answer {
        let who = format!("loft-microsandbox {PROTOCOL}");
        keys.answer(&who, &self.loft.signed(), server, challenge)
    }

    /// Another `msb` may be there, of the version before, which may not read what this one writes.
    fn can_run(&self) -> Result<()> {
        if self.identity.has_runtime {
            Ok(())
        } else {
            Err(unavailable(runtime::missing()))
        }
    }

    fn say(&self, word: Word) {
        // Nobody listens any more if this program is about to end.
        let _ = self.words.send(word);
    }

    /// Joins a stream with a port that the machine reaches. It looks up the name itself.
    async fn join(
        &self,
        id: MachineId,
        stream: StreamId,
        host: String,
        port: i64,
        mut items: Items<Received>,
    ) -> Result<()> {
        self.can_run()?;
        self.machines.be_awake(&id).await?;
        let Ok(port) = u16::try_from(port) else {
            return Err(Problem::new(Reason::Refused, "There is no such port"));
        };
        let client = AgentClient::connect_sandbox(&name_of(&id)).await.map_err(cut_off)?;
        let to = TcpConnect { host, port, bulk: None };
        let (number, mut messages) = client.stream(MessageType::TcpConnect, &to).await.map_err(cut_off)?;
        let reading = self.reading(stream, Input::Port(Box::new(client), number), None);

        let mut next = None;
        loop {
            let message = match next.take() {
                Some(message) => Some(message),
                None => messages.recv().await,
            };
            let Some(message) = message else {
                return Err(unavailable("The sandbox isn't responding"));
            };
            match message.t {
                MessageType::TcpConnected => items.push(Received::Connected).await,
                MessageType::TcpFailed => {
                    let failed: TcpFailed = message.payload().map_err(unavailable)?;
                    return Err(Problem::new(Reason::Refused, failed.error));
                }
                MessageType::TcpData => {
                    let mut bytes = message.payload::<TcpData>().map_err(unavailable)?.data;
                    while bytes.len() < PIECE {
                        match messages.try_recv() {
                            Ok(more) if more.t == MessageType::TcpData => {
                                bytes.extend(more.payload::<TcpData>().map_err(unavailable)?.data);
                            }
                            other => {
                                next = other.ok();
                                break;
                            }
                        }
                    }
                    reading.stream.window.take(bytes.len()).await;
                    items.push(Received::Bytes(Bytes::from(bytes))).await;
                }
                // Nothing more comes from there, and that is all that is read here.
                MessageType::TcpEof | MessageType::TcpClosed => return Ok(()),
                _ => {}
            }
        }
    }
}

fn told(Next { key, signature, former }: Next) -> NextKey {
    NextKey { key, signature, former }
}

impl Rpcs for Answers {
    async fn hello(&self, HelloParams { challenge, server }: HelloParams) -> std::result::Result<Program, HelloError> {
        let Identity {
            invitation,
            version,
            has_runtime,
            home,
            is_service,
            ..
        } = &*self.identity;
        let keys = self.keys();
        let Answer { signature, next } = self.answer(&keys, &server, &challenge);
        Ok(Program {
            protocol: PROTOCOL,
            version: (*version).into(),
            name: system::name(),
            arch: std::env::consts::ARCH.into(),
            system: std::env::consts::OS.into(),
            key: keys.public(),
            signature,
            invitation: invitation.clone(),
            has_runtime: *has_runtime,
            problem: system::problem(),
            next: next.map(told),
            wants_new_key: keys.is_due(),
            resizes: true,
            updates: *is_service,
            usual: system::usual(),
            not_updated: update::noted(home),
        })
    }

    async fn next_key(&self, NextKeyParams { challenge, server }: NextKeyParams) -> Result<NextKey> {
        let mut keys = self.keys();
        keys.make_next().map_err(unavailable)?;
        let next = self.answer(&keys, &server, &challenge).next.map(told);
        next.ok_or_else(|| unavailable("There is no next key"))
    }

    async fn key_taken(&self, KeyTakenParams { key }: KeyTakenParams) -> Result<()> {
        self.keys().taken(&key).map_err(unavailable)
    }

    async fn welcome(&self) -> std::result::Result<(), WelcomeError> {
        let Identity { home, version, .. } = &*self.identity;
        update::welcomed(home, version).unwrap_or_else(|problem| eprintln!("{problem}"));
        self.say(Word::Welcome);
        Ok(())
    }

    async fn refuse(&self, RefuseParams { why }: RefuseParams) -> std::result::Result<(), RefuseError> {
        self.say(Word::Refused(why));
        Ok(())
    }

    async fn another(&self) -> std::result::Result<(), AnotherError> {
        self.say(Word::Another);
        Ok(())
    }

    async fn update(&self, asked: UpdateParams) -> Result<()> {
        let UpdateParams {
            file,
            sha256,
            signature,
        } = asked;
        let Identity { home, version, .. } = &*self.identity;
        let taken = update::take(home, &self.loft, version, &file, &sha256, &signature).await;
        taken.map_err(|problem| Problem::new(Reason::Refused, problem))
    }

    async fn leave(&self) -> Result<()> {
        self.machines.destroy_all().await?;
        self.say(Word::Leave);
        Ok(())
    }

    async fn list(&self) -> Result<Having> {
        let all = self.machines.list().await?.into_iter();
        let machines = all.map(|(id, state)| {
            let id = id.parse().map_err(unavailable)?;
            Ok(Machine {
                takes: self.machines.takes(&id).try_into().ok(),
                to_wake: (state == MachineState::Asleep)
                    .then(|| self.machines.to_wake(&id))
                    .flatten()
                    .and_then(|bytes| bytes.try_into().ok()),
                id,
                state,
            })
        });
        Ok(Having {
            machines: machines.collect::<Result<_>>()?,
            trouble: self.machines.trouble(),
        })
    }

    async fn limits(&self, together: Together) -> std::result::Result<(), LimitsError> {
        self.machines.limit(together);
        Ok(())
    }

    async fn vitals(&self) -> std::result::Result<Vitals, VitalsError> {
        let Folders { sandboxes, asleep, .. } = &self.machines.folders;
        let home = vitals::home();
        let all = [sandboxes, asleep].map(|folder| match &home {
            Some((name, home)) if vitals::is_same_volume(home, folder) => (name.clone(), folder.clone()),
            _ => (folder.display().to_string(), folder.clone()),
        });
        let measured = vitals::measure(all.into()).await;
        Ok(Vitals {
            system: measured.system,
            started_at: measured.started_at.map(|at| at as f64),
            processor: Processor {
                used: measured.processor.used,
                threads: measured.processor.threads.into(),
            },
            load: measured.load.map(|load| Load {
                one: load.one,
                five: load.five,
                fifteen: load.fifteen,
            }),
            memory: Memory {
                used: measured.memory.used as f64,
                size: measured.memory.size as f64,
            },
            disks: measured
                .disks
                .into_iter()
                .map(|disk| Disk {
                    folder: disk.folder,
                    free: disk.free as f64,
                    size: disk.size as f64,
                })
                .collect(),
        })
    }

    async fn create(&self, new: NewMachine) -> Result<()> {
        self.can_run()?;
        self.machines.create(&new).await
    }

    async fn wake(&self, WakeParams { id }: WakeParams) -> Result<()> {
        self.can_run()?;
        self.machines.wake(&id).await
    }

    async fn sleep(&self, SleepParams { id }: SleepParams) -> Result<Kept> {
        self.can_run()?;
        self.machines.sleep(&id).await
    }

    async fn resize(&self, asked: ResizeParams) -> Result<Cost> {
        self.can_run()?;
        let change = Change {
            cpus: asked.cpus.map(fitting).transpose()?,
            memory: asked.memory_mb.map(fitting).transpose()?,
            disk: asked.disk_mb.map(fitting).transpose()?,
        };
        let may = match (asked.only_asks, asked.may_restart) {
            (true, _) => May::Ask,
            (false, true) => May::Restart,
            (false, false) => May::Live,
        };
        self.machines.resize(&asked.id, change, may).await
    }

    async fn destroy(&self, DestroyParams { id }: DestroyParams) -> Result<()> {
        self.machines.destroy(&id).await
    }

    async fn run(&self, RunParams { id, stream, argv }: RunParams, mut items: Items<Printed>) -> Result<()> {
        self.can_run()?;
        self.machines.be_awake(&id).await?;
        let Some((program, args)) = argv.split_first() else {
            return Err(Problem::new(Reason::Refused, "There is no program to run"));
        };
        let machine = Sandbox::get(&name_of(&id)).await.map_err(refused)?;
        let started = machine
            .exec_stream_with(program, |options| options.args(args).stdin_pipe())
            .await;
        let mut running = started.map_err(refused)?;
        let Some(sink) = running.take_stdin() else {
            return Err(unavailable("Nothing can be written to the program"));
        };
        let mut reading = self.reading(stream, Input::Program(sink), Some(running.control()));

        let mut next = None;
        loop {
            let event = match next.take() {
                Some(event) => event,
                None => running.recv().await,
            };
            // What came while the last piece went out goes together.
            let mut all = |first: &[u8], is_out: bool| {
                let mut bytes = first.to_vec();
                while bytes.len() < PIECE {
                    match running.recv().now_or_never() {
                        Some(Some(ExecEvent::Stdout(more))) if is_out => bytes.extend_from_slice(&more),
                        Some(Some(ExecEvent::Stderr(more))) if !is_out => bytes.extend_from_slice(&more),
                        other => {
                            next = other;
                            break;
                        }
                    }
                }
                Bytes::from(bytes)
            };
            match event {
                Some(ExecEvent::Started { .. }) => items.push(Printed::Started).await,
                Some(ExecEvent::Stdout(first)) => {
                    let bytes = all(&first, true);
                    reading.stream.window.take(bytes.len()).await;
                    items.push(Printed::Stdout { bytes }).await;
                }
                Some(ExecEvent::Stderr(first)) => {
                    let bytes = all(&first, false);
                    reading.stream.window.take(bytes.len()).await;
                    items.push(Printed::Stderr { bytes }).await;
                }
                Some(ExecEvent::Exited { code }) => {
                    reading.program = None;
                    items.push(Printed::Ended { code: code.into() }).await;
                    return Ok(());
                }
                Some(ExecEvent::Failed(failed)) => {
                    reading.program = None;
                    return Err(Problem::new(Reason::Refused, failed.message));
                }
                // It reads no more, which is its own affair.
                Some(ExecEvent::StdinError(_)) => {}
                None => return Err(unavailable("The sandbox isn't responding")),
            }
        }
    }

    async fn connect(&self, params: ConnectParams, items: Items<Received>) -> Result<()> {
        let ConnectParams { id, stream, port } = params;
        // It tries all that it finds under that name.
        self.join(id, stream, "localhost".into(), port, items).await
    }

    async fn reach(&self, params: ReachParams, items: Items<Received>) -> Result<()> {
        let ReachParams { id, stream, host, port } = params;
        self.join(id, stream, host, port, items).await
    }

    async fn send(&self, SendParams { stream, bytes }: SendParams) -> Result<()> {
        let stream = self.stream(&stream)?;
        let _turn = stream.turn.lock().await;
        match &stream.input {
            Input::Program(sink) => sink.write(bytes).await.map_err(refused),
            Input::Port(client, id) => {
                let data = TcpData { data: bytes.into_vec() };
                client.send(*id, MessageType::TcpData, &data).await.map_err(cut_off)
            }
        }
    }

    async fn taken(&self, TakenParams { stream, bytes }: TakenParams) -> std::result::Result<(), TakenError> {
        // Of one that has ended, nobody waits for it.
        if let Ok(stream) = self.stream(&stream) {
            stream.window.taken(bytes);
        }
        Ok(())
    }

    async fn end(&self, EndParams { stream }: EndParams) -> Result<()> {
        let stream = self.stream(&stream)?;
        let _turn = stream.turn.lock().await;
        match &stream.input {
            Input::Program(sink) => sink.close().await.map_err(refused),
            Input::Port(client, id) => client.send(*id, MessageType::TcpEof, &TcpEof {}).await.map_err(cut_off),
        }
    }
}
