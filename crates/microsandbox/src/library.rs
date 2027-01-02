//! What the machines need of microsandbox, so that their rules can be tried without any.

use std::num::NonZero;
use std::path::Path;
use std::sync::{Mutex, PoisonError};
use std::time::Duration;

use loft_resident::vitals;
use microsandbox::sandbox::{DestroyOptions, NetworkPolicy, PullPolicy, SandboxInspectedSettings, SandboxStatus};
use microsandbox::{Checkpoint, MicrosandboxError, RegistryAuth, Sandbox};
use microsandbox_image::ImageError;
use oci_client::errors::{OciDistributionError, OciErrorCode};
use serde::{Deserialize, Serialize};

use crate::packed::unpacked;
use crate::protocol::{MachineProblemEncoded as Problem, NewMachine, Reason, RegistryAccess};
use crate::system;

pub type Result<T> = std::result::Result<T, Problem>;

/// In MB, where Loft does not say it. Of its own it would be 4 GB. It takes only as much of the server's disk as is written.
pub const DISK: u32 = 32 * 1024;
/// More than one CPU for each of the server's is of no use, and this many are the most that Loft asks for.
const MOST_CPUS: u8 = 64;
/// In MB. Memory that comes later does so in blocks.
const BLOCK: u32 = 1024;
/// So long a machine may take to use what it got, or to let go of what it gives back.
const CHANGING: Duration = Duration::from_secs(30);
/// The guest gives freed memory back little by little. After this long, little more comes.
const GIVING_BACK: Duration = Duration::from_secs(10);
/// As long as a computer may take that is shut down.
const SHUTDOWN: Duration = Duration::from_secs(60);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Status {
    Running,
    Paused,
    /// Stopped, crashed, or not up yet.
    Down,
}

/// What a machine may get while it runs, of what it was started for. That takes nothing until it has it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Most {
    pub cpus: u8,
    /// In MB.
    pub memory: u32,
}

impl Most {
    pub fn with(self, cpus: u8, memory: u32) -> Self {
        Self {
            cpus: self.cpus.max(cpus),
            memory: self.memory.max(memory),
        }
    }
}

/// Another size, in MB. What is not said stays as it is.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Change {
    pub cpus: Option<u8>,
    pub memory: Option<u32>,
    pub disk: Option<u32>,
}

/// All of these are by the name of a machine.
pub trait Library: Send + Sync + 'static {
    /// Nothing only if it is certain that there is none.
    fn status(&self, name: &str) -> impl Future<Output = Result<Option<Status>>> + Send;
    fn names(&self) -> impl Future<Output = Result<Vec<String>>> + Send;
    /// Whoever drops this gives it up.
    fn create(&self, name: &str, new: &NewMachine, most: Most) -> impl Future<Output = Result<()>> + Send;
    /// What a machine may be started for, as far as that takes nothing until it is there.
    fn server(&self) -> Most;
    /// Whether a disk may grow while its machine runs.
    fn grows_disk_live(&self) -> bool {
        system::GROWS_LIVE
    }
    /// Whether the drive of a folder makes files smaller by itself. Where nobody can tell, it counts as one that does.
    fn compresses(&self, folder: &Path) -> bool {
        system::compresses(folder)
    }
    /// What is wrong with machines though they run, as a person is to read it.
    fn trouble(&self) -> Option<String> {
        None
    }
    /// While it runs; with `most` it is started anew for that, if it runs. Answers how much memory it has then.
    fn resize(&self, name: &str, change: Change, most: Option<Most>) -> impl Future<Output = Result<u32>> + Send;
    fn start(&self, name: &str) -> impl Future<Output = Result<()>> + Send;
    /// Has a running one give back the memory that only holds what its disk has too, so that it isn't saved.
    fn let_go(&self, name: &str) -> impl Future<Output = Result<()>> + Send;
    fn pause(&self, name: &str) -> impl Future<Output = Result<()>> + Send;
    fn resume(&self, name: &str) -> impl Future<Output = Result<()>> + Send;
    /// Its disk, its memory and what runs in it, whole or not at all. With `is_packed` it is compressed while it is
    /// written. Answers how large it is unpacked, in bytes.
    fn save(&self, name: &str, file: &Path, is_packed: bool) -> impl Future<Output = Result<u64>> + Send;
    fn restore(&self, name: &str, file: &Path, idle: Duration) -> impl Future<Output = Result<()>> + Send;
    /// As a computer is shut down.
    fn stop(&self, name: &str) -> impl Future<Output = Result<()>> + Send;
    fn destroy(&self, name: &str) -> impl Future<Output = Result<()>> + Send;
    /// Writes a file inside a running machine as its guest agent.
    fn write_file(&self, name: &str, path: &str, content: &[u8]) -> impl Future<Output = Result<()>> + Send;
}

pub fn missing(what: impl ToString) -> Problem {
    Problem::new(Reason::Missing, what)
}

pub fn unavailable(why: impl ToString) -> Problem {
    Problem::new(Reason::Unavailable, why)
}

/// What microsandbox does not do.
pub fn refused(error: MicrosandboxError) -> Problem {
    match error {
        MicrosandboxError::SandboxNotFound(_) => missing("The sandbox no longer exists"),
        MicrosandboxError::AgentClient(_) | MicrosandboxError::Database(_) => unavailable(error),
        _ => Problem::new(Reason::Refused, error),
    }
}

/// Why a registry did not give an image. What it says itself may repeat what it was sent.
pub fn not_given(error: &OciDistributionError, NewMachine { image, access, .. }: &NewMachine) -> Problem {
    use OciDistributionError as Said;
    let codes = |codes: &[OciErrorCode]| match error {
        Said::RegistryError { envelope, .. } => envelope.errors.iter().any(|one| codes.contains(&one.code)),
        _ => false,
    };
    let status = |statuses: &[u16]| matches!(error, Said::ServerError { code, .. } if statuses.contains(code));
    if matches!(error, Said::UnauthorizedError { .. } | Said::AuthenticationFailure(_))
        || status(&[401, 403])
        || codes(&[OciErrorCode::Unauthorized, OciErrorCode::Denied])
    {
        let why = match access {
            None => format!("The registry doesn't offer {image} publicly: it's private, or it doesn't exist"),
            Some(RegistryAccess { user, .. }) => format!("The registry doesn't let {user} download {image}"),
        };
        return Problem::new(Reason::Denied, why);
    }
    if matches!(error, Said::ImageManifestNotFoundError(_))
        || status(&[404])
        || codes(&[
            OciErrorCode::ManifestUnknown,
            OciErrorCode::NameUnknown,
            OciErrorCode::NotFound,
        ])
    {
        return Problem::new(Reason::Refused, format!("The image {image} doesn't exist"));
    }
    if matches!(error, Said::UrlParseError(_)) {
        return Problem::new(Reason::Refused, format!("{image} isn't the name of an image"));
    }
    unavailable(format!("The registry of {image} returned an unexpected answer"))
}

/// Whether memory was not taken away as programs have it.
fn in_use(error: &MicrosandboxError) -> bool {
    std::iter::successors(Some(error as &dyn std::error::Error), |error| error.source())
        .any(|error| error.to_string().contains("memory shrink"))
}

/// As microsandbox has it.
pub fn fitting<T: TryFrom<i64>>(number: i64) -> Result<T> {
    T::try_from(number).map_err(|_| Problem::new(Reason::Refused, "This is more than a sandbox can have"))
}

/// What Linux goes by there, where all is well: the clock of the processor. The others stand still at times.
const CLOCK: &str = "/sys/devices/system/clocksource/clocksource0/current_clocksource";
const GOOD_CLOCK: &str = "tsc";

/// What isn't written yet can't be let go of, and only whole blocks of 2 MB are given back: hence the first and the last.
const LET_GO: &str = "sync; echo 3 > /proc/sys/vm/drop_caches; echo 1 > /proc/sys/vm/compact_memory";

/// What sandboxes reach: the public internet, and nothing of the server or of the network that it is in.
pub fn network() -> NetworkPolicy {
    NetworkPolicy::default()
}

#[derive(Default)]
pub struct Microsandbox {
    /// Of the machine that was started last.
    clock: Mutex<Option<String>>,
}

impl Microsandbox {
    /// Looks by which clock a machine goes that was started just now: `system::ENVIRONMENT` has it take the right one, which
    /// another version of microsandbox may not heed. What cannot be read is no reason to have no machine.
    async fn look_at_clock(&self, name: &str) {
        if !cfg!(windows) {
            return;
        }
        let read = async { Sandbox::get(name).await?.exec("cat", [CLOCK]).await };
        let Some(clock) = read.await.ok().and_then(|said| said.stdout().ok()) else {
            return;
        };
        let wrong = (!clock.starts_with(GOOD_CLOCK)).then(|| {
            format!(
                "The clocks of new sandboxes may be slow: they go by “{}” with this version of microsandbox. Please report this to Loft",
                clock.trim()
            )
        });
        wrong.iter().for_each(|wrong| eprintln!("{name}: {wrong}"));
        *self.clock.lock().unwrap_or_else(PoisonError::into_inner) = wrong;
    }
}

impl Library for Microsandbox {
    async fn status(&self, name: &str) -> Result<Option<Status>> {
        let status = async { Sandbox::get(name).await?.status().await };
        match status.await {
            Ok(SandboxStatus::Running | SandboxStatus::Draining) => Ok(Some(Status::Running)),
            Ok(SandboxStatus::Paused) => Ok(Some(Status::Paused)),
            Ok(_) => Ok(Some(Status::Down)),
            Err(MicrosandboxError::SandboxNotFound(_)) => Ok(None),
            Err(error) => Err(refused(error)),
        }
    }

    async fn names(&self) -> Result<Vec<String>> {
        let mut names = Vec::new();
        let mut cursor: Option<String> = None;
        loop {
            let page = Sandbox::list_with(|list| match cursor.take() {
                Some(cursor) => list.cursor(cursor),
                None => list,
            });
            let page = page.await.map_err(refused)?;
            names.extend(page.sandboxes.iter().map(|machine| machine.name().to_owned()));
            cursor = page.next_cursor;
            if cursor.is_none() {
                return Ok(names);
            }
        }
    }

    async fn create(&self, name: &str, new: &NewMachine, most: Most) -> Result<()> {
        let (cpus, memory): (u8, u32) = (fitting(new.cpus)?, fitting(new.memory_mb)?);
        let disk = new.disk_mb.map_or(Ok(DISK), fitting)?;
        let idle = fitting(new.idle_seconds)?;
        // Without a word of it, microsandbox looks for logins of this user, such as those of Docker.
        let (auth, pull) = match &new.access {
            None => (RegistryAuth::Anonymous, PullPolicy::IfMissing),
            // Asked for each time, so that an access that was taken back counts.
            Some(RegistryAccess { user, token }) => {
                let auth = RegistryAuth::Basic {
                    username: user.clone(),
                    password: token.0.clone(),
                };
                (auth, PullPolicy::Always)
            }
        };
        let machine = Sandbox::builder(name)
            .image(new.image.as_str())
            .registry(|registry| registry.auth(auth))
            .pull_policy(pull)
            .cpus(cpus)
            .max_cpus(most.cpus)
            .memory(memory)
            .max_memory(most.memory)
            .root_disk(disk)
            .idle_timeout(Duration::from_secs(idle))
            .network(|net| net.policy(network()))
            .create_detached();
        machine.await.map(drop).map_err(|error| match error {
            MicrosandboxError::Image(ImageError::Registry(error)) => not_given(&error, new),
            error => refused(error),
        })?;
        self.look_at_clock(name).await;
        Ok(())
    }

    fn server(&self) -> Most {
        let cpus = std::thread::available_parallelism().map_or(1, NonZero::get);
        let memory = vitals::memory() / (1024 * 1024);
        Most {
            cpus: u8::try_from(cpus).unwrap_or(MOST_CPUS).min(MOST_CPUS),
            // Windows sets all of it aside at once.
            memory: if system::GROWS_LIVE {
                u32::try_from(memory).unwrap_or(u32::MAX) / BLOCK * BLOCK
            } else {
                0
            },
        }
    }

    fn trouble(&self) -> Option<String> {
        self.clock.lock().unwrap_or_else(PoisonError::into_inner).clone()
    }

    async fn resize(&self, name: &str, change: Change, most: Option<Most>) -> Result<u32> {
        let mut changing = Sandbox::get(name).await.map_err(refused)?.modify();
        if let Some(cpus) = change.cpus {
            changing = changing.cpus(cpus);
        }
        if let Some(memory) = change.memory {
            changing = changing.memory(memory);
        }
        if let Some(disk) = change.disk {
            changing = changing.root_disk_size(disk);
        }
        if let Some(most) = most {
            changing = changing.max_cpus(most.cpus).max_memory(most.memory).restart();
        }
        changing.apply().await.map_err(|error| match error {
            // It says this in bytes.
            MicrosandboxError::ControlClient(_) if change.memory.is_some() && in_use(&error) => Problem::new(
                Reason::Refused,
                "Its programs use more memory than that. End some of them first",
            ),
            error => refused(error),
        })?;
        let machine = Sandbox::get(name).await.map_err(refused)?;
        if most.is_none() && (change.cpus.is_some() || change.memory.is_some()) {
            let settled = machine.wait_until_resized_with_timeout(CHANGING).await;
            settled.map_err(refused)?;
        }
        match machine.config().await.map_err(refused)?.settings {
            SandboxInspectedSettings::Local(spec) => Ok(spec.resources.memory_mib),
            SandboxInspectedSettings::Remote(_) => Err(unavailable("The sandbox isn't on this server")),
        }
    }

    async fn start(&self, name: &str) -> Result<()> {
        Sandbox::start_detached(name).await.map(drop).map_err(refused)?;
        self.look_at_clock(name).await;
        Ok(())
    }

    async fn let_go(&self, name: &str) -> Result<()> {
        // Elsewhere, memory that was given back is saved all the same.
        if !cfg!(target_os = "linux") {
            return Ok(());
        }

        let letting_go = async {
            let machine = Sandbox::get(name).await?;
            machine
                .exec_with("bash", |bash| bash.args(["-c", LET_GO]).user("root").stdin_null())
                .await
        };
        let said = tokio::time::timeout(CHANGING, letting_go)
            .await
            .map_err(|_| unavailable("This takes too long"))?
            .map_err(refused)?;
        if !said.status().success {
            return Err(unavailable(said.stderr().unwrap_or_default()));
        }

        tokio::time::sleep(GIVING_BACK).await;
        Ok(())
    }

    async fn pause(&self, name: &str) -> Result<()> {
        Sandbox::get(name)
            .await
            .map_err(refused)?
            .pause()
            .await
            .map_err(refused)
    }

    async fn resume(&self, name: &str) -> Result<()> {
        Sandbox::get(name)
            .await
            .map_err(refused)?
            .resume()
            .await
            .map_err(refused)
    }

    async fn save(&self, name: &str, file: &Path, is_packed: bool) -> Result<u64> {
        let whole = Checkpoint::builder(name).from_sandbox(name).full().force();
        whole.create_archive(file, !is_packed).await.map_err(refused)?;
        let size = if is_packed {
            unpacked(file).await
        } else {
            file.metadata().map(|about| about.len())
        };
        size.map_err(unavailable)
    }

    async fn restore(&self, name: &str, file: &Path, idle: Duration) -> Result<()> {
        let machine = Sandbox::restore(file.to_string_lossy())
            .name(name)
            .idle_timeout(idle)
            .network_policy(network())
            .restore();
        machine.await.map(drop).map_err(refused)
    }

    async fn stop(&self, name: &str) -> Result<()> {
        let machine = Sandbox::get(name).await.map_err(refused)?;
        machine.stop_with_timeout(SHUTDOWN).await.map_err(refused)
    }

    async fn destroy(&self, name: &str) -> Result<()> {
        let machine = Sandbox::get(name).await.map_err(refused)?;
        let at_once = DestroyOptions {
            force: true,
            ..DestroyOptions::default()
        };
        machine.destroy_with(at_once).await.map_err(refused)
    }

    async fn write_file(&self, name: &str, path: &str, content: &[u8]) -> Result<()> {
        Sandbox::get(name)
            .await
            .map_err(refused)?
            .fs()
            .write(path, content)
            .await
            .map_err(refused)
    }
}
