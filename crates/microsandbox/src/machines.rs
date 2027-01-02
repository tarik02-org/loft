//! What becomes of the machines. One that sleeps is a file, `asleep/<name>.msb`: its disk, its memory and what ran in
//! it. The file is there before the machine goes, and goes once the machine is there again. So whenever this program is
//! cut off, one of both is whole, and a machine that is there counts for more than a file.

use std::collections::{BTreeMap, HashMap};
use std::io::{self, ErrorKind};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use futures_util::future::join_all;
use loft_resident::files::write_private;
use loft_resident::vitals;
use serde::{Deserialize, Serialize};
use tokio::sync::OwnedMutexGuard;

use crate::folders::Folders;
use crate::library::{Change, DISK, Library, Most, Result, Status, fitting, missing, unavailable};
use crate::packed::{is_packed, unpacked};
use crate::protocol::{Cost, Kept, MachineId, MachineProblemEncoded, MachineState, NewMachine, Reason, Together};
use crate::system::taken;

/// What another size may cost. With `Ask`, that is only answered.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum May {
    Ask,
    Live,
    Restart,
}

const PREFIX: &str = "loft-";
/// Without the file that says it, so that no machine is forgotten for good.
const IDLE: Duration = Duration::from_secs(24 * 60 * 60);
/// Linux guest sysctl for virtual-only RW reservations (WASM, V8, `oxc_allocator`) in sandboxes without swap.
const OVERCOMMIT_MEMORY: &str = "/proc/sys/vm/overcommit_memory";
const OVERCOMMIT_ALWAYS: &[u8] = b"1\n";

pub fn name_of(id: &MachineId) -> String {
    format!("{PREFIX}{}", id.as_str())
}

fn gone() -> crate::protocol::MachineProblemEncoded {
    missing("The sandbox no longer exists")
}

fn bytes(gb: i64) -> u64 {
    u64::try_from(gb).unwrap_or(0).saturating_mul(GB)
}

fn removed(done: io::Result<()>) -> Result<()> {
    match done {
        Err(error) if error.kind() != ErrorKind::NotFound => Err(unavailable(error)),
        _ => Ok(()),
    }
}

fn refuse(why: impl ToString) -> MachineProblemEncoded {
    MachineProblemEncoded::new(Reason::Refused, why)
}

const GB: u64 = 1024 * 1024 * 1024;
/// Of the drive, for as long as one that wakes is there twice.
const TO_WAKE: u64 = 2 * GB;

/// What a computer has for all machines together, where somebody else needs the rest of it.
#[derive(Clone, Debug)]
pub struct Bounds {
    /// Where a person has said nothing.
    pub usual: Together,
    /// In bytes: so much of the drive stays free of new ones.
    pub keeps_free: u64,
}

/// What a machine that is awake takes of what all have together. Memory is in MB.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
struct Takes {
    cpus: u32,
    memory: u32,
}

/// One that is on its way counts as awake until this is dropped.
struct Coming<'a> {
    all: &'a Mutex<HashMap<String, Takes>>,
    name: String,
}

impl Drop for Coming<'_> {
    fn drop(&mut self) {
        self.all
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .remove(&self.name);
    }
}

/// How much of the disk all in a folder takes. What goes meanwhile is not counted.
fn weight(folder: &Path) -> u64 {
    let Ok(all) = std::fs::read_dir(folder) else { return 0 };
    all.flatten()
        .map(|one| match one.file_type() {
            Ok(kind) if kind.is_dir() => weight(&one.path()),
            Ok(kind) if kind.is_file() => taken(&one.path()).unwrap_or(0),
            _ => 0,
        })
        .sum()
}

/// What is known of the size of a machine beside what microsandbox knows. Of one from before this was kept, nothing is.
#[derive(Default, Serialize, Deserialize)]
struct Size {
    cpus: Option<u8>,
    /// How much memory it has, in MB, and with how much it was started: it never has less until it is started anew.
    memory: Option<u32>,
    started_with: Option<u32>,
    most: Option<Most>,
    disk: Option<u32>,
    /// What it gets as it wakes, and whether it may be started anew for that.
    due: Option<(Change, bool)>,
    /// How large the compressed file of its last sleep is once it is unpacked, in bytes.
    unpacked: Option<u64>,
}

impl Size {
    /// What another size costs one that runs.
    fn cost(&self, Change { cpus, memory, disk }: Change, grows_disk_live: bool) -> Cost {
        if disk.is_some() && !grows_disk_live {
            return Cost::Restart;
        }
        let has_room = match (self.most, self.started_with) {
            (Some(most), Some(least)) => {
                cpus.is_none_or(|cpus| cpus <= most.cpus)
                    && memory.is_none_or(|memory| (least..=most.memory).contains(&memory))
            }
            _ => cpus.is_none() && memory.is_none(),
        };
        if has_room { Cost::Live } else { Cost::Restart }
    }
}

pub struct Machines<L> {
    pub library: L,
    pub folders: Folders,
    idle: PathBuf,
    sizes: PathBuf,
    turns: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    /// Nothing on a server, whose machines may have all of it.
    bounds: Option<Bounds>,
    /// What a person has said for all of them.
    together: Mutex<Option<Together>>,
    coming: Mutex<HashMap<String, Takes>>,
    /// Whether the computer is about to end, and no machine is to begin.
    ends: AtomicBool,
}

impl<L: Library> Machines<L> {
    /// Without what an end in the middle has left there.
    pub async fn new(library: L, folders: Folders, bounds: Option<Bounds>) -> Result<Self> {
        let Folders {
            home,
            sandboxes,
            asleep,
            ..
        } = &folders;
        let (idle, sizes) = (home.join("idle"), home.join("sizes"));
        for own in [sandboxes, asleep, &idle, &sizes] {
            if own.starts_with(home) {
                std::fs::create_dir_all(own).map_err(unavailable)?;
            }
        }
        let mut sleeping = Vec::new();
        if folders.away().is_none() {
            for file in std::fs::read_dir(asleep).map_err(unavailable)? {
                let file = file.map_err(unavailable)?;
                let name = file.file_name().to_string_lossy().into_owned();
                if name.contains(".tmp.") {
                    removed(std::fs::remove_file(file.path()))?;
                } else if let Some(name) = name.strip_suffix(".msb") {
                    sleeping.push((name.to_owned(), file.path()));
                }
            }
            for name in library
                .names()
                .await?
                .iter()
                .filter(|name| name.starts_with("archive-stage-"))
            {
                library.destroy(name).await?;
            }
        }
        let machines = Self {
            library,
            folders,
            idle,
            sizes,
            turns: Mutex::default(),
            bounds,
            together: Mutex::default(),
            coming: Mutex::default(),
            ends: AtomicBool::default(),
        };
        for (name, file) in sleeping {
            // It is tried again as it wakes.
            if let Err(problem) = machines.count(&name, &file).await {
                eprintln!("Couldn't see how large {name} is: {}", problem.detail);
            }
        }
        Ok(machines)
    }

    /// How large a file is unpacked if it is compressed. Counts it if that isn't known: a version from before may have
    /// written its size anew.
    async fn count(&self, name: &str, file: &Path) -> Result<Option<u64>> {
        if !is_packed(file).map_err(unavailable)? {
            return Ok(None);
        }
        if let Some(known) = self.size_of(name).unpacked {
            return Ok(Some(known));
        }
        let counted = unpacked(file).await.map_err(unavailable)?;
        self.keep_unpacked(name, counted);
        Ok(Some(counted))
    }

    /// What a person lets all of them have. Those that are awake stay so.
    pub fn limit(&self, together: Together) {
        *self.together.lock().unwrap_or_else(PoisonError::into_inner) = Some(together);
    }

    fn together(&self) -> Option<Together> {
        let Bounds { usual, .. } = self.bounds.as_ref()?;
        let said = (*self.together.lock().unwrap_or_else(PoisonError::into_inner)).unwrap_or(*usual);
        Some(Together {
            cpus: said.cpus.or(usual.cpus),
            memory_mb: said.memory_mb.or(usual.memory_mb),
            disk_gb: said.disk_gb.or(usual.disk_gb),
        })
    }

    fn coming(&self) -> HashMap<String, Takes> {
        self.coming.lock().unwrap_or_else(PoisonError::into_inner).clone()
    }

    /// Whether one may be awake with that beside the others. It counts as awake from here on.
    async fn admit(&self, name: &str, cpus: Option<u8>, memory: Option<u32>) -> Result<Option<Coming<'_>>> {
        if self.ends.load(Ordering::SeqCst) {
            return Err(unavailable("The computer is shutting down"));
        }
        let Some(most) = self.together() else { return Ok(None) };
        let own = Takes {
            cpus: cpus.unwrap_or_default().into(),
            memory: memory.unwrap_or_default(),
        };
        // Before the names: one that comes to be there meanwhile is seen here or there.
        let mut awake = self.coming();
        for name in self.library.names().await? {
            // One that is paused has its memory too.
            if let Some(Status::Running | Status::Paused) = self.library.status(&name).await? {
                let Size { cpus, memory, .. } = self.size_of(&name);
                awake.insert(
                    name,
                    Takes {
                        cpus: cpus.unwrap_or_default().into(),
                        memory: memory.unwrap_or_default(),
                    },
                );
            }
        }
        let mut coming = self.coming.lock().unwrap_or_else(PoisonError::into_inner);
        awake.extend(coming.clone());
        awake.remove(name);
        let sum = |part: fn(&Takes) -> u32| i64::from(awake.values().map(part).sum::<u32>() + part(&own));
        let says = |what: &str, all: String, most: String| {
            refuse(format!(
                "The sandboxes awake there would have {all} {what} together, and the limit is {most}. One goes to sleep automatically when nothing runs there for a while"
            ))
        };
        let (cpus, memory) = (sum(|one| one.cpus), sum(|one| one.memory));
        if let Some(most) = most.cpus.filter(|most| cpus > *most) {
            return Err(says("CPUs", cpus.to_string(), most.to_string()));
        }
        if let Some(most) = most.memory_mb.filter(|most| memory > *most) {
            let gb = |mb: i64| format!("{} GB", (mb as f64 / 102.4).round() / 10.0);
            return Err(says("of memory", gb(memory), gb(most)));
        }
        coming.insert(name.into(), own);
        Ok(Some(Coming {
            all: &self.coming,
            name: name.into(),
        }))
    }

    /// Of the drive where sandboxes are awake. One that wakes comes to be there too.
    fn free(&self) -> u64 {
        vitals::free(&self.folders.sandboxes).unwrap_or(u64::MAX)
    }

    fn used(&self) -> u64 {
        self.folders.all().map(weight).sum()
    }

    /// Nothing is certain without its folders.
    fn is_there(&self) -> Result<()> {
        self.folders.away().map_or(Ok(()), |folder| {
            Err(unavailable(format!(
                "The folder {} isn't there, and the sandboxes need it. Check that its drive is connected",
                folder.display()
            )))
        })
    }

    /// Whether there is room for a new one. It takes next to nothing at first, so this is about what is there already.
    fn has_room_for_new(&self) -> Result<()> {
        let (Some(bounds), Some(most)) = (&self.bounds, self.together()) else {
            return Ok(());
        };
        if self.free() < bounds.keeps_free {
            return Err(refuse(format!(
                "Its drive is almost full: less than {} GB are free. Delete something there, or sandboxes that you no longer need",
                bounds.keeps_free / GB
            )));
        }
        if let Some(most) = most.disk_gb.filter(|most| self.used() >= bytes(*most)) {
            return Err(refuse(format!(
                "Its sandboxes take all of the {most} GB that they may have on its disk. Delete some that you no longer need"
            )));
        }
        Ok(())
    }

    /// Said before it is too late: one whose disk cannot be written any more may lose what it has.
    pub fn trouble(&self) -> Option<String> {
        let (bounds, most) = (self.bounds.as_ref()?, self.together()?);
        let free = self.free();
        if free < bounds.keeps_free {
            return Some(format!(
                "Its drive is almost full: {} GB are free. New sandboxes need {} GB, and those that are there fail once it is full",
                free / GB,
                bounds.keeps_free / GB
            ));
        }
        if let Some(free) = vitals::free(&self.folders.asleep).filter(|free| *free < bounds.keeps_free) {
            return Some(format!(
                "The drive for sleeping sandboxes is almost full: {} GB are free. Once it is full, a sandbox that goes to sleep loses its running programs",
                free / GB
            ));
        }
        if let Some(most) = most.disk_gb {
            let used = self.used();
            if used >= bytes(most) / 10 * 9 {
                return Some(format!(
                    "Its sandboxes take {} of the {most} GB that they may have on its disk",
                    used / GB
                ));
            }
        }
        self.library.trouble()
    }

    /// Stops all that are awake, as the computer is about to end: their files are whole then. With `false` it does not after
    /// all.
    pub async fn end(&self, ends: bool) {
        self.ends.store(ends, Ordering::SeqCst);
        let Ok(names) = self.library.names().await else { return };
        let stops = names.iter().filter(|_| ends).map(async |name| {
            let status = self.library.status(name).await;
            if let Ok(Some(Status::Paused)) = status {
                self.library.resume(name).await?;
            }
            if let Ok(Some(Status::Running | Status::Paused)) = status {
                self.library.stop(name).await?;
            }
            Ok::<_, MachineProblemEncoded>(())
        });
        for problem in join_all(stops).await.into_iter().filter_map(Result::err) {
            eprintln!("Couldn't stop a sandbox: {}", problem.detail);
        }
    }

    /// Whoever does something with a machine waits for who did so before.
    async fn turn(&self, id: &MachineId) -> Result<OwnedMutexGuard<()>> {
        let turn = {
            let mut turns = self.turns.lock().unwrap_or_else(PoisonError::into_inner);
            // Only who has a turn or waits for one has a copy.
            turns.retain(|_, turn| Arc::strong_count(turn) > 1);
            turns.entry(id.to_string()).or_default().clone()
        };
        let turn = turn.lock_owned().await;
        self.is_there()?;
        Ok(turn)
    }

    fn file(&self, id: &MachineId) -> PathBuf {
        self.folders.asleep.join(format!("{}.msb", name_of(id)))
    }

    /// Fails if it is not certain, as Loft gives up a machine that is gone.
    pub async fn list(&self) -> Result<BTreeMap<String, MachineState>> {
        self.is_there()?;
        // The files first: one that wakes meanwhile is seen twice, and never missed.
        let mut found = BTreeMap::new();
        for file in std::fs::read_dir(&self.folders.asleep).map_err(unavailable)? {
            let name = file.map_err(unavailable)?.file_name();
            let id = name
                .to_str()
                .and_then(|name| name.strip_prefix(PREFIX)?.strip_suffix(".msb"));
            if let Some(id) = id {
                found.insert(id.to_owned(), MachineState::Asleep);
            }
        }
        for name in self.library.names().await? {
            let Some(id) = name.strip_prefix(PREFIX) else { continue };
            let state = match self.library.status(&name).await? {
                Some(Status::Running | Status::Paused) => MachineState::Awake,
                Some(Status::Down) => MachineState::Stopped,
                None => continue,
            };
            found.insert(id.to_owned(), state);
        }
        Ok(found)
    }

    /// How much of the disk one takes, awake or asleep, in bytes.
    pub fn takes(&self, id: &MachineId) -> u64 {
        weight(&self.folders.sandboxes.join(name_of(id))) + taken(&self.file(id)).unwrap_or(0)
    }

    /// How much room one that sleeps needs beside its file to wake, in bytes.
    pub fn to_wake(&self, id: &MachineId) -> Option<u64> {
        let file = self.file(id);
        if is_packed(&file).ok()? {
            return self.size_of(&name_of(id)).unpacked;
        }
        let Folders { sandboxes, asleep, .. } = &self.folders;
        let gets_as_small = match (self.library.compresses(asleep), self.library.compresses(sandboxes)) {
            (Some(asleep), Some(sandboxes)) => asleep && sandboxes,
            (None, None) => vitals::is_same_volume(asleep, sandboxes),
            _ => false,
        };
        if gets_as_small {
            taken(&file).ok()
        } else {
            Some(file.metadata().ok()?.len())
        }
    }

    pub async fn create(&self, new: &NewMachine) -> Result<()> {
        let _turn = self.turn(&new.id).await?;
        let name = name_of(&new.id);
        // Loft asks once more if it did not hear the answer.
        match self.library.status(&name).await? {
            Some(Status::Running) => return Ok(()),
            Some(_) => self.library.destroy(&name).await?,
            None => {}
        }
        let (cpus, memory) = (fitting(new.cpus)?, fitting(new.memory_mb)?);
        self.has_room_for_new()?;
        let _coming = self.admit(&name, Some(cpus), Some(memory)).await?;
        std::fs::write(self.idle.join(&name), new.idle_seconds.to_string()).map_err(unavailable)?;
        let most = self.library.server().with(cpus, memory);
        let size = Size {
            cpus: Some(cpus),
            memory: Some(memory),
            started_with: Some(memory),
            most: Some(most),
            disk: new.disk_mb.map(fitting).transpose()?,
            due: None,
            unpacked: None,
        };
        self.keep_size(&name, &size)?;
        self.library.create(&name, new, most).await?;
        self.configure_guest(&name).await;
        Ok(())
    }

    /// Answers what that costs. If it is more than it may, nothing is changed.
    pub async fn resize(&self, id: &MachineId, mut change: Change, may: May) -> Result<Cost> {
        let _turn = self.turn(id).await?;
        let name = name_of(id);
        let status = self.library.status(&name).await?;
        if status.is_none() && !self.file(id).exists() {
            return Err(gone());
        }
        let mut size = self.size_of(&name);
        let disk = size.due.and_then(|(due, _)| due.disk).or(size.disk).unwrap_or(DISK);
        if change.disk.is_some_and(|wanted| wanted < disk) {
            return Err(MachineProblemEncoded::new(
                Reason::Refused,
                "A disk can't be made smaller",
            ));
        }
        // Loft asks once more if it did not hear the answer.
        change.disk = change.disk.filter(|wanted| *wanted > disk);
        let cost = if status == Some(Status::Down) {
            Cost::Live
        } else {
            size.cost(change, self.library.grows_disk_live())
        };
        if change == Change::default() || may == May::Ask || (cost == Cost::Restart && may == May::Live) {
            return Ok(cost);
        }
        if status.is_none() {
            let (before, may_restart) = size.due.unwrap_or_default();
            let due = Change {
                cpus: change.cpus.or(before.cpus),
                memory: change.memory.or(before.memory),
                disk: change.disk.or(before.disk),
            };
            size.due = Some((due, may_restart || cost == Cost::Restart));
            self.keep_size(&name, &size)?;
            return Ok(cost);
        }
        let _coming = if status == Some(Status::Down) {
            None
        } else {
            self.admit(&name, change.cpus.or(size.cpus), change.memory.or(size.memory))
                .await?
        };
        if status == Some(Status::Paused) {
            self.library.resume(&name).await?;
        }
        let is_running = status != Some(Status::Down);
        let is_started = cost == Cost::Restart || !is_running;
        self.change(&name, size, change, is_started, is_running).await?;
        Ok(cost)
    }

    /// Of one that is there. `is_started`: it is started anew for it, now or when it is next.
    async fn change(
        &self,
        name: &str,
        mut size: Size,
        change: Change,
        is_started: bool,
        is_running: bool,
    ) -> Result<()> {
        let most = is_started.then(|| {
            let (cpus, memory) = (change.cpus.unwrap_or(1), change.memory.or(size.memory).unwrap_or(1));
            // Of one from before, only microsandbox knows how large it is, and lets it have at least that.
            size.most.unwrap_or(self.library.server()).with(cpus, memory)
        });
        let memory = match self.library.resize(name, change, most).await {
            Ok(memory) => {
                if is_started && is_running {
                    self.configure_guest(name).await;
                }
                memory
            }
            Err(error) => {
                // A failed restart resize can roll back and boot the previous config while still returning Err.
                if is_started && is_running && matches!(self.library.status(name).await, Ok(Some(Status::Running))) {
                    self.configure_guest(name).await;
                }
                return Err(error);
            }
        };
        size.memory = Some(memory);
        size.cpus = change.cpus.or(size.cpus);
        if most.is_some() {
            size.most = most;
            size.started_with = Some(memory);
        }
        size.disk = change.disk.or(size.disk);
        size.due = None;
        self.keep_size(name, &size)
    }

    pub async fn wake(&self, id: &MachineId) -> Result<()> {
        let _turn = self.turn(id).await?;
        let (name, file) = (name_of(id), self.file(id));
        let status = self.library.status(&name).await?;
        let Size { cpus, memory, .. } = self.size_of(&name);
        let _coming = match status {
            Some(Status::Running) => None,
            _ => self.admit(&name, cpus, memory).await?,
        };
        let needs = if self.bounds.is_some() && status.is_none() && file.exists() {
            self.count(&name, &file).await?.or_else(|| self.to_wake(id))
        } else {
            None
        };
        if let Some(needs) = needs.map(|needs| needs.saturating_add(TO_WAKE))
            && self.free() < needs
        {
            return Err(refuse(format!(
                "It needs {} GB of its drive to wake, and less are free",
                needs.div_ceil(GB)
            )));
        }
        match status {
            Some(Status::Running) => {}
            Some(Status::Paused) => self.library.resume(&name).await?,
            Some(Status::Down) => {
                self.library.start(&name).await?;
                let mut size = self.size_of(&name);
                size.started_with = size.started_with.and(size.memory);
                self.keep_size(&name, &size)?;
            }
            None if file.exists() => self.library.restore(&name, &file, self.idle_of(&name)).await?,
            None => return Err(gone()),
        }
        removed(std::fs::remove_file(file))?;
        let size = self.size_of(&name);
        let mut needs_guest_config = status != Some(Status::Running);
        if let Some((change, may_restart)) = size.due {
            let is_started = may_restart && size.cost(change, self.library.grows_disk_live()) == Cost::Restart;
            // It is awake all the same, and gets it the next time.
            if let Err(problem) = self.change(&name, size, change, is_started, true).await {
                eprintln!("Couldn't change the size of {name}: {}", problem.detail);
            }
            // `change` already configured a running guest after a restart attempt, and a stopped one must not be booted.
            if is_started {
                needs_guest_config = false;
            }
        }
        if needs_guest_config {
            self.configure_guest(&name).await;
        }
        Ok(())
    }

    /// It is paused first, so nothing happens in it that the file does not have. If its memory cannot be saved, it is
    /// stopped as a computer is.
    pub async fn sleep(&self, id: &MachineId) -> Result<Kept> {
        let _turn = self.turn(id).await?;
        let (name, file) = (name_of(id), self.file(id));
        match self.library.status(&name).await? {
            None if file.exists() => return Ok(Kept::Programs),
            None => return Err(gone()),
            Some(Status::Down) => {
                removed(std::fs::remove_file(file))?;
                return Ok(Kept::Disk);
            }
            Some(Status::Running) => {
                if let Err(problem) = self.library.let_go(&name).await {
                    eprintln!("{name} didn't let go of its caches: {}", problem.detail);
                }
                self.library.pause(&name).await?;
            }
            Some(Status::Paused) => {}
        }
        let is_packed = self.library.compresses(&self.folders.asleep) == Some(false);
        let kept = match self.library.save(&name, &file, is_packed).await {
            Ok(unpacked) => {
                // The machine goes even if this fails: on a full drive, that is what makes room.
                self.keep_unpacked(&name, unpacked);
                self.library.destroy(&name).await?;
                Kept::Programs
            }
            Err(problem) => {
                eprintln!("Couldn't save the memory of {name}: {}", problem.detail);
                // One of an earlier sleep, which would be taken for this one.
                removed(std::fs::remove_file(&file))?;
                self.library.resume(&name).await?;
                self.library.stop(&name).await?;
                Kept::Disk
            }
        };
        Ok(kept)
    }

    /// Of a server that is removed, whose folders go after that. So it goes on where one of them is away.
    pub async fn destroy_all(&self) -> Result<()> {
        for name in self.library.names().await? {
            if name.starts_with(PREFIX) {
                self.library.destroy(&name).await?;
            }
        }
        Ok(())
    }

    pub async fn destroy(&self, id: &MachineId) -> Result<()> {
        let _turn = self.turn(id).await?;
        let name = name_of(id);
        if self.library.status(&name).await?.is_some() {
            self.library.destroy(&name).await?;
        }
        removed(std::fs::remove_file(self.file(id)))?;
        removed(std::fs::remove_file(self.sizes.join(&name)))?;
        removed(std::fs::remove_file(self.idle.join(name)))
    }

    /// Fails for one that is not awake: of its own, microsandbox would start it.
    pub async fn be_awake(&self, id: &MachineId) -> Result<()> {
        match self.library.status(&name_of(id)).await? {
            Some(Status::Running) => Ok(()),
            Some(_) => Err(unavailable("The sandbox isn't awake")),
            None if self.file(id).exists() => Err(unavailable("The sandbox is asleep")),
            None => Err(gone()),
        }
    }

    fn size_of(&self, name: &str) -> Size {
        self.kept_size(name).unwrap_or_default()
    }

    /// Fails where there is one that can't be read, so that nobody writes over it.
    fn kept_size(&self, name: &str) -> Result<Size> {
        match std::fs::read(self.sizes.join(name)) {
            Ok(text) => serde_json::from_slice(&text).map_err(unavailable),
            Err(problem) if problem.kind() == std::io::ErrorKind::NotFound => Ok(Size::default()),
            Err(problem) => Err(unavailable(problem)),
        }
    }

    fn keep_unpacked(&self, name: &str, unpacked: u64) {
        let unpacked = Some(unpacked);
        let kept = self
            .kept_size(name)
            .and_then(|size| self.keep_size(name, &Size { unpacked, ..size }));
        if let Err(problem) = kept {
            eprintln!("Couldn't keep how large {name} is: {}", problem.detail);
        }
    }

    fn keep_size(&self, name: &str, size: &Size) -> Result<()> {
        let text = serde_json::to_vec(size).map_err(unavailable)?;
        write_private(&self.sizes.join(name), &text, 0o600).map_err(unavailable)
    }

    fn idle_of(&self, name: &str) -> Duration {
        let kept = std::fs::read_to_string(self.idle.join(name)).ok();
        kept.and_then(|text| text.parse().ok())
            .map_or(IDLE, Duration::from_secs)
    }

    async fn configure_guest(&self, name: &str) {
        if let Err(problem) = self
            .library
            .write_file(name, OVERCOMMIT_MEMORY, OVERCOMMIT_ALWAYS)
            .await
        {
            eprintln!("Couldn't enable vm.overcommit_memory in {name}: {}", problem.detail);
        }
    }
}
