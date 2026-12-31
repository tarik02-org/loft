//! Holds what a person decided and what goes on, and makes and ends the sandbox by it. Everything that is asked, by Loft
//! or at the computer, comes together here.

use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::{Arc, MutexGuard, PoisonError};
use std::time::Duration;

use data_encoding::HEXLOWER;
use loft_resident::files::{private_folder, real};
use loft_resident::key::Keys;
use loft_resident::problem::{Problem, Result};
use loft_resident::update::take;
use ring::digest::{SHA256, digest};
use serde::{Deserialize, Serialize};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::sync::{Mutex, Notify, watch};
use tokio::time::{sleep, timeout};

use crate::link::config::{Access, By, Change, Config, Folder, Rules, Ticket, chosen, closed_of, folder_of, given_of};
use crate::link::place::Place;
use crate::link::proxy;
use crate::link::system::{self, Closing, Connection, Inside, Stream, is_shut};
use crate::link::words::{Closed, Running};

/// The door is a small program that is on the disk already, but a computer may just be starting. Windows writes the rights
/// of the sandbox on each file of the folders, before it begins and after it has ended.
const DOOR: Duration = Duration::from_secs(if cfg!(windows) { 180 } else { 15 });

/// As many pi-envs are kept, so that a server that goes back to the version before does not send it again.
const PROGRAMS: usize = 3;

pub struct Keeper {
    pub place: Place,
    keys: std::sync::Mutex<Keys>,
    pub program: PathBuf,
    pub state: watch::Sender<State>,
    /// One at a time makes the sandbox or ends it.
    turn: Mutex<()>,
    /// To call the server now, and not when it would have been tried again.
    pub call: Notify,
    /// Told to have the program end.
    pub end: Notify,
}

#[derive(Debug, Clone, PartialEq)]
pub struct State {
    pub config: Config,
    pub link: Link,
    /// Why the sandbox did not start.
    pub trouble: Option<String>,
    /// Which folders the one that is there does without, and why.
    pub left_out: Vec<String>,
    pub running: Vec<Running>,
    pub is_removed: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum Link {
    Away { trouble: Option<String> },
    Pairing { code: String },
    Connected,
    Denied,
}

impl State {
    /// What a person has to know, in one line.
    pub fn trouble(&self) -> Option<String> {
        let left_out = (!self.left_out.is_empty()).then(|| self.left_out.join(". "));
        self.trouble.clone().or(left_out)
    }
}

impl Keeper {
    pub fn new(place: Place, config: Config) -> Result<Arc<Self>> {
        place.make()?;
        Ok(Arc::new(Self {
            keys: std::sync::Mutex::new(Keys::of(&place.key())?),
            place,
            program: std::env::current_exe()?,
            state: watch::Sender::new(State {
                config,
                link: Link::Away { trouble: None },
                trouble: None,
                left_out: Vec::new(),
                running: Vec::new(),
                is_removed: false,
            }),
            turn: Mutex::new(()),
            call: Notify::new(),
            end: Notify::new(),
        }))
    }

    /// Never held while something is waited for.
    pub fn keys(&self) -> MutexGuard<'_, Keys> {
        self.keys.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Whoever looks at this computer sees the key that Loft has now.
    pub fn has_taken(&self, key: &str) -> Result<()> {
        self.keys().taken(key)?;
        self.state.send_modify(|_| {});
        Ok(())
    }

    pub fn config(&self) -> Config {
        self.state.borrow().config.clone()
    }

    /// Kept first, and true after that.
    pub fn set(&self, change: impl FnOnce(&mut Config)) -> Result<()> {
        let mut config = self.config();
        change(&mut config);
        if config != self.state.borrow().config {
            config.write(&self.place.config())?;
            self.state.send_modify(|state| state.config = config);
        }
        Ok(())
    }

    pub fn tell(&self, change: impl FnOnce(&mut State)) {
        self.state.send_if_modified(|state| {
            let before = state.clone();
            change(state);
            *state != before
        });
    }

    /// Answers with the number of commands that this would end, and changes nothing, unless they may end.
    pub async fn change(&self, change: &Change, may_end: bool) -> Result<usize> {
        let before = self.config();
        let is_known = |path: &Path| {
            let mut tickets = before.tickets.iter();
            before.rules.folders.iter().any(|one| one.path == path) || tickets.any(|one| one.path == path)
        };
        let own = self.place.loft.root();
        let change = found(change, is_known, own)?;
        let _turn = self.turn.lock().await;
        let Config { rules, tickets, .. } = self.config();
        let (next, left) = match &change {
            Change::NoFolder { path } | Change::NoTicket { path } if tickets.iter().any(|one| one.path == *path) => {
                let others = tickets.iter().filter(|one| one.path != *path);
                (rules.clone(), others.cloned().collect())
            }
            _ => {
                let mut next = rules.with(&change)?;
                if let Change::Folder { path, .. } = &change
                    && !rules.folders.iter().any(|one| one.path == *path)
                {
                    for closed in chosen(path, &home(), own)?.into_iter().skip(1) {
                        next = next.with(&Change::NoFolder { path: closed.path })?;
                    }
                }
                let others = tickets.iter().filter(|one| !next.show(&one.path));
                let left: Vec<_> = others.cloned().collect();
                (next, left)
            }
        };
        // The proxy looks at the rules each time, so only these need another sandbox.
        let has_lost = tickets.iter().any(|one| !one.waits && !left.contains(one));
        let inside = if next.folders == rules.folders && !has_lost {
            None
        } else {
            self.inside().await?
        };
        if let Some(inside) = &inside
            && inside.running > 0
            && !may_end
        {
            return Ok(inside.running);
        }
        // Before they count: if it cannot be ended, it goes on by those that were there, and they are said to be in force.
        if inside.is_some() {
            self.end_sandbox().await?;
        }
        let is_same = next.folders == rules.folders;
        self.set(|config| (config.rules, config.tickets) = (next, left))?;
        if !is_same {
            // It was about the folders from before. If it is still so, the next sandbox says it again.
            self.tell(|state| state.trouble = None);
        }
        Ok(0)
    }

    /// Has agents read a file, or a folder with all in it. Answers with where it really is, and ends nothing: if
    /// commands run where nobody can read beside them, it is not given, and this is how many there are.
    pub async fn give(&self, path: &Path) -> Result<std::result::Result<PathBuf, usize>> {
        let path = given_of(path, &home(), self.place.loft.root())?;
        loft_sandbox::can_give(&path)?;
        let _turn = self.turn.lock().await;
        if self.config().shows(&path) {
            return Ok(Ok(path));
        }
        let inside = self.inside().await?;
        let running = inside.as_ref().map_or(0, |inside| inside.running);
        if running > 0 && !system::READS_BESIDE {
            return Ok(Err(running));
        }
        if inside.is_some() && running == 0 {
            self.end_sandbox().await?;
        }
        self.set(|config| {
            config.tickets.push(Ticket {
                path: path.clone(),
                waits: running > 0,
            });
            config.tickets.sort_by(|one, other| one.path.cmp(&other.path));
        })?;
        Ok(Ok(path))
    }

    /// Loft needs a ticket no more. It cannot end commands by that, so a sandbox in which some run has it until its end.
    pub async fn give_back(&self, path: &Path) -> Result<()> {
        let _turn = self.turn.lock().await;
        let Some(ticket) = self.config().tickets.into_iter().find(|one| one.path == path) else {
            return Ok(());
        };
        if !ticket.waits && self.inside().await?.is_some_and(|inside| inside.running == 0) {
            self.end_sandbox().await?;
        }
        self.set(|config| config.tickets.retain(|one| *one != ticket))
    }

    pub fn pause(&self, by: By) -> Result<()> {
        self.set(|config| {
            config.paused = if config.paused == Some(By::Here) {
                Some(By::Here)
            } else {
                Some(by)
            }
        })
    }

    pub fn resume(&self, by: By) -> Result<()> {
        self.set(|config| {
            if by == By::Here || config.paused == Some(By::Loft) {
                config.paused = None;
            }
        })
    }

    /// Ends all that runs, and is paused after it, or the next command would start at once.
    pub async fn stop(&self, by: By) -> Result<()> {
        self.pause(by)?;
        let _turn = self.turn.lock().await;
        self.end_sandbox().await
    }

    /// Ends all that runs and forgets the server and the key. Who holds the keeper ends it then.
    pub async fn remove(&self) -> Result<()> {
        let _turn = self.turn.lock().await;
        self.end_sandbox().await?;
        self.place.remove()?;
        self.tell(|state| state.is_removed = true);
        Ok(())
    }

    /// A connection to a new pi-env in the sandbox, which is made if it is not there.
    pub async fn open(&self, program: &str, token: &str) -> std::result::Result<Stream, Closed> {
        let _turn = self.turn.lock().await;
        if self.config().paused.is_some() || self.state.borrow().is_removed {
            return Err(Closed::Paused);
        }
        let opened = async {
            self.ensure_sandbox().await?;
            let mut door = system::to_door(&self.place).await?;
            door.write_all(format!("pi-env {program} {token}\n").as_bytes()).await?;
            Ok(door)
        };
        let opened: Result<Stream> = opened.await;
        self.tell(|state| state.trouble = opened.as_ref().err().map(Problem::to_string));
        opened.map_err(|_| Closed::Trouble)
    }

    /// A connection to a new pi-env beside the sandbox, which sees all tickets and writes nothing.
    pub fn open_beside(&self, program: &str, token: &str) -> std::result::Result<Stream, Closed> {
        if self.config().paused.is_some() || self.state.borrow().is_removed {
            return Err(Closed::Paused);
        }
        system::reader(self, program, token).map_err(|_| Closed::Trouble)
    }

    /// A connection to what listens on a port in the sandbox, which is not made for that.
    pub async fn reach(&self, port: u16) -> std::result::Result<Box<dyn Connection>, Closed> {
        timeout(DOOR, system::reach(&self.place, port))
            .await
            .unwrap_or(Err(Closed::Trouble))
    }

    /// A connection to another host from here, where the rules let the sandbox have one.
    pub async fn reach_out(&self, host: &str, port: u16) -> std::result::Result<Box<dyn Connection>, Closed> {
        proxy::reach_out(&self.config().rules, host, port)
            .await
            .map(|one| Box::new(one) as Box<dyn Connection>)
            .map_err(|error| match error.kind() {
                ErrorKind::PermissionDenied => Closed::Forbidden,
                _ => Closed::Nobody,
            })
    }

    pub fn has(&self, program: &str) -> bool {
        self.place.program(program).is_file()
    }

    /// Keeps a pi-env, if it is the one that was asked for.
    pub fn keep(&self, sha256: &str, bytes: &[u8]) -> Result<()> {
        take(bytes, sha256, &self.place.program(sha256))?;
        let mut all: Vec<_> = std::fs::read_dir(self.place.programs())?
            .flatten()
            .filter_map(|one| Some((one.metadata().ok()?.modified().ok()?, one.path())))
            .collect();
        all.sort();
        for (_, old) in all.iter().rev().skip(PROGRAMS) {
            // What runs of it goes on without its file, and it is sent again if it is asked for.
            let _ = std::fs::remove_dir_all(old);
        }
        Ok(())
    }

    /// What the door says, or nothing if there is no sandbox. One that does not answer is still there.
    pub async fn inside(&self) -> Result<Option<Inside>> {
        let said = match timeout(DOOR, self.ask_door("hello")).await {
            Ok(Ok(line)) => serde_json::from_str(&line).ok(),
            Ok(Err(error)) if is_shut(&error) => return Ok(None),
            _ => None,
        };
        let silent = "The commands in the sandbox aren't responding. Stop them with: loft link stop";
        said.map(Some).ok_or_else(|| Problem::said(silent))
    }

    async fn ask_door(&self, words: &str) -> std::io::Result<String> {
        let mut door = system::to_door(&self.place).await?;
        door.write_all(format!("{words}\n").as_bytes()).await?;
        let mut line = String::new();
        BufReader::new(door.take(4096)).read_line(&mut line).await?;
        Ok(line)
    }

    async fn end_sandbox(&self) -> Result<()> {
        let door = self.place.door();
        let ending = async {
            loop {
                match system::to_door(&self.place).await {
                    Ok(_) => {}
                    // It ended as this one came to it.
                    Err(error) if error.kind() == ErrorKind::ConnectionReset => {}
                    // Nobody listens there any more, or never did.
                    Err(error) if is_shut(&error) => return Ok(()),
                    Err(error) => return Err(Problem::at(&door, error)),
                }
                // Its socket is there for a moment longer than the door itself, and whoever comes then hears nothing.
                let _ = self.ask_door("stop").await;
                sleep(Duration::from_millis(10)).await;
            }
        };
        let ended = timeout(DOOR, ending).await;
        ended.map_err(|_| Problem::said("Couldn't stop the commands in the sandbox"))??;
        self.tell(|state| {
            state.running.clear();
            state.left_out.clear();
        });
        Ok(())
    }

    /// Does something with what a sandbox is made of now.
    pub fn closing<A>(&self, make: impl FnOnce(&Closing<'_>) -> Result<A>) -> Result<A> {
        let config = self.config();
        make(&Closing {
            program: &self.program,
            place: &self.place,
            rules: &Rules {
                folders: unchanged(&config),
                ..config.rules.clone()
            },
            path: &config.path,
            digest: &made_by(&config.rules.folders)?,
            tickets: &made_by(&paths_of(&config.tickets))?,
        })
    }

    async fn ensure_sandbox(&self) -> Result<()> {
        let config = self.config();
        let (digest, tickets) = (made_by(&config.rules.folders)?, made_by(&paths_of(&config.tickets))?);
        match self.inside().await? {
            Some(inside) if inside.digest == digest && (inside.running > 0 || inside.tickets == tickets) => {
                return Ok(());
            }
            // The rules were changed while no keeper was there, or what ran is over for which tickets had to wait.
            Some(_) => self.end_sandbox().await?,
            None => {}
        }
        // pi-env's notes in there are of commands that ended with their sandbox.
        let tmp = self.place.tmp();
        std::fs::remove_dir_all(&tmp)
            .and_then(|()| private_folder(&tmp))
            .map_err(|e| Problem::at(&tmp, e))?;
        let (mut child, log) = self.closing(system::start)?;
        let is_open = self.inside().await.is_ok_and(|inside| inside.is_some());
        let ended = child.try_wait()?;
        // Whoever starts a process has to hear of its end, or it stays in the system's list.
        std::thread::spawn(move || child.wait());
        if is_open {
            // Before anything of an agent runs in there, which could write into it.
            let left_out = loft_sandbox::left_out(&log);
            self.tell(|state| state.left_out = left_out);
            return self.set(|config| config.tickets.iter_mut().for_each(|one| one.waits = false));
        }
        // It knows more of why than the last line of a log.
        system::check()?;
        let said = std::fs::read_to_string(&log).unwrap_or_default();
        let last = said.trim().lines().last().unwrap_or("no details given").to_owned();
        Err(Problem::said(match ended {
            Some(_) => format!("The sandbox didn't start: {last}"),
            None => format!("The sandbox isn't responding: {last}"),
        }))
    }
}

/// The folders of a change as they are on the disk. One that was chosen before may be gone meanwhile, and stays chosen.
pub fn found(change: &Change, is_known: impl Fn(&Path) -> bool, own: &Path) -> Result<Change> {
    let home = home();
    let there = |path: &Path, access| match access {
        Access::None => closed_of(path, own),
        _ => folder_of(path, access, &home, own),
    };
    Ok(match change {
        Change::Folder { path, access } => Change::Folder {
            path: there(path, *access)?,
            access: *access,
        },
        Change::Rules { rules } => {
            let mut rules = rules.clone();
            // The home folder is known, and still not to be written.
            let is_new = |one: &Folder| {
                !is_known(&one.path) || one.access == Access::Write && real(&home).is_ok_and(|home| home == one.path)
            };
            for folder in rules.folders.iter_mut().filter(|one| is_new(one)) {
                folder.path = there(&folder.path, folder.access)?;
            }
            Change::Rules { rules }
        }
        Change::NoFolder { path } => Change::NoFolder {
            // As it was chosen, whatever is in its place now.
            path: if is_known(path) {
                path.clone()
            } else {
                closed_of(path, own)?
            },
        },
        Change::NoTicket { path } => Change::NoTicket {
            path: if is_known(path) {
                path.clone()
            } else {
                real(path).unwrap_or_else(|_| path.clone())
            },
        },
        Change::Site { .. } | Change::NoSite { .. } | Change::Network { .. } => change.clone(),
    })
}

/// Of the rules, what a sandbox cannot change once it is there. Where programs are found is none of them: that counts for
/// the next one, and is no reason to end what runs.
fn made_by(what: &impl Serialize) -> Result<String> {
    let all = serde_json::to_vec(what)?;
    Ok(HEXLOWER.encode(digest(&SHA256, &all).as_ref()))
}

fn paths_of(tickets: &[Ticket]) -> Vec<&Path> {
    tickets.iter().map(|one| one.path.as_path()).collect()
}

fn home() -> PathBuf {
    std::env::home_dir().unwrap_or_default()
}

/// All that is shown, and closed. Somebody with the right to write around a chosen folder can put a link in its place, to
/// where nobody has allowed anything. What is closed stays so, and where it leads now is closed too.
fn unchanged(config: &Config) -> Vec<Folder> {
    let tickets = config.tickets.iter().map(|one| Folder {
        path: one.path.clone(),
        access: Access::Read,
    });
    let all = config.rules.folders.iter().cloned().chain(tickets);
    all.flat_map(|one| match (real(&one.path), one.access) {
        (Ok(real), _) if real == one.path => vec![one],
        (Ok(real), Access::None) => vec![
            one,
            Folder {
                path: real,
                access: Access::None,
            },
        ],
        (Err(_), Access::None) => vec![one],
        _ => Vec::new(),
    })
    .collect()
}
