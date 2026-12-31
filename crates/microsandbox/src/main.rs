//! What a person types, and what the service is started with.

use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use clap::{Parser, Subcommand};
use data_encoding::HEXLOWER;
use loft_microsandbox::answers::{Answers, Identity};
use loft_microsandbox::calls::{Word, serve, stay};
use loft_microsandbox::folders::{Elsewhere, Folders, check_new, full};
use loft_microsandbox::library::Microsandbox;
use loft_microsandbox::machines::{Bounds, Machines};
use loft_microsandbox::{protocol, runtime, system, update};
use loft_resident::files::{gone, private_folder, text_of, write_private};
use loft_resident::key::Keys;
use loft_resident::licenses::for_people;
use loft_resident::loft::Loft;
use loft_resident::problem::{Problem, Result};
use loft_resident::service::Service;
use loft_resident::update::put;
use ring::digest::{SHA256, digest};
use tokio::sync::mpsc;
use tokio::time::timeout;

/// That of the Loft that it was built with, and gives it out.
const VERSION: &str = match option_env!("LOFT_MICROSANDBOX_VERSION") {
    // Without one, a workflow gives an empty one.
    Some(version) if !version.is_empty() => version,
    _ => "dev",
};
/// So long Loft may take to let in who has its word.
const PATIENCE: Duration = Duration::from_secs(30);

/// Runs sandboxes for your Loft on this server, with microsandbox.
#[derive(Parser)]
#[command(name = "loft-microsandbox", version = VERSION, arg_required_else_help = true, disable_help_subcommand = true)]
struct Line {
    #[command(subcommand)]
    what: What,
}

#[derive(Subcommand)]
enum What {
    /// Connect this server to your Loft, or update this program
    Connect {
        /// The address of your Loft server, such as https://loft.example.com
        address: String,
        /// The code from the command that Loft shows, which identifies this server
        #[arg(long, value_name = "WORD")]
        invitation: Option<String>,
        /// The key hash of a Loft server without a certificate, from the command that Loft shows. Only that server is trusted
        #[arg(long, value_name = "HASH")]
        pin: Option<String>,
        /// Where all of this program goes, such as /data/loft or G:\Loft. A folder in your home folder without it
        #[arg(long, value_name = "FOLDER", env = "LOFT_FOLDER")]
        folder: Option<PathBuf>,
        #[command(flatten)]
        elsewhere: Elsewhere,
    },
    /// Disconnect this server, and delete all its sandboxes and this program's data
    Remove,
    /// Run it in this terminal instead of as a service
    Run,
    /// Put the one in place that Loft has sent, for the service
    #[command(hide = true)]
    Put,
    /// Show the licenses of the software in this program
    Licenses,
}

#[tokio::main]
async fn main() -> ExitCode {
    let done = match Line::parse().what {
        What::Connect {
            address,
            invitation,
            pin,
            folder,
            elsewhere,
        } => connect(address.trim_end_matches('/'), pin, invitation, folder, elsewhere).await,
        What::Remove => remove().await,
        What::Run => run().await,
        What::Put => put_newer().await,
        What::Licenses => for_people(include_str!("../THIRD_PARTY_NOTICES.json")).map(|text| print!("{text}")),
    };
    match done {
        Ok(()) => ExitCode::SUCCESS,
        Err(problem) => {
            eprintln!("{problem}");
            ExitCode::FAILURE
        }
    }
}

/// All that this program has for one Loft: the machines too, as it is the home of microsandbox.
struct Place(PathBuf);

/// Says where it is, if a person chose another folder. It stays where it is found without being told.
fn elsewhere(own: &Path) -> PathBuf {
    own.with_extension("folder")
}

impl Place {
    fn of(loft: &str, folder: Option<PathBuf>) -> Result<Self> {
        let home = std::env::home_dir().ok_or_else(|| Problem::said("This user has no home folder"))?;
        let name = HEXLOWER.encode(&digest(&SHA256, loft.as_bytes()).as_ref()[..4]);
        let own = home.join(".loft-microsandbox").join(&name);
        let known = match text_of(&elsewhere(&own))? {
            Some(place) if !Path::new(&place).exists() => {
                return Err(Problem::said(format!(
                    "This server's folder {place} isn't there. Check that its drive is connected. If you don't need its sandboxes any more, delete {}",
                    elsewhere(&own).display()
                )));
            }
            Some(place) => Some(PathBuf::from(place)),
            None => own.join("loft").exists().then(|| own.clone()),
        };
        let Some(folder) = folder else {
            return Self(known.unwrap_or(own)).fitting();
        };
        let Self(place) = Self(full(&folder)?.join(&name)).fitting()?;
        match known {
            Some(known) if known == place => {}
            Some(known) if known.join("loft").exists() => {
                return Err(Problem::said(format!(
                    "Its sandboxes are in {} already. To have them elsewhere, remove it there first: {} remove",
                    known.display(),
                    update::places(&known).now.display()
                )));
            }
            cut_off => {
                check_new(&place)?;
                // Of a try that was cut off, in which nobody had anything yet.
                cut_off.map_or(Ok(()), |known| Self(known).clear())?;
            }
        }
        private_folder(&place).map_err(|error| Problem::at(&place, error))?;
        system::make_private(&place)?;
        if let Some(parent) = own.parent() {
            private_folder(parent).map_err(|error| Problem::at(parent, error))?;
        }
        write_private(&elsewhere(&own), place.to_string_lossy().as_bytes(), 0o600)?;
        Ok(Self(place))
    }

    /// Itself, if sockets fit into it.
    fn fitting(self) -> Result<Self> {
        if self.0.as_os_str().len() > system::LONGEST_FOLDER {
            return Err(Problem::said(format!(
                "The path {} is too long for what sandboxes have below it. It can have {} characters",
                self.0.display(),
                system::LONGEST_FOLDER
            )));
        }
        Ok(self)
    }

    /// Of the program that runs, which the service starts from there.
    fn own() -> Result<Self> {
        let program = std::env::current_exe()?;
        match program.parent() {
            Some(folder) if folder.join("loft").exists() => Ok(Self(folder.into())),
            _ => Err(Problem::said(
                "Run the copy of this program that is with its sandboxes, in the folder ~/.loft-microsandbox or in the one that you chose",
            )),
        }
    }

    fn program(&self) -> PathBuf {
        update::places(&self.0).now
    }

    /// Of the Loft that it is connected with; nothing before that.
    fn loft(&self) -> Result<Option<Loft>> {
        let pin = text_of(&self.0.join("pin"))?;
        Ok(text_of(&self.0.join("loft"))?.map(|address| Loft { address, pin }))
    }

    fn keep(&self, Loft { address, pin }: &Loft) -> Result<()> {
        if let Some(pin) = pin {
            write_private(&self.0.join("pin"), pin.as_bytes(), 0o600)?;
        }
        write_private(&self.0.join("loft"), address.as_bytes(), 0o600)
    }

    fn service(&self) -> Service {
        let own = self.0.file_name().unwrap_or_default().to_string_lossy();
        Service {
            title: "Loft Microsandbox",
            name: format!("loft-microsandbox-{own}"),
            program: self.program(),
            args: &["run"],
            // Where a process can become another one, it finds them itself: `enter`.
            environment: if cfg!(windows) { self.environment() } else { Vec::new() },
            gives_way: true,
            log: self.0.join("log"),
        }
    }

    /// All that microsandbox reads of it.
    fn environment(&self) -> Vec<(String, String)> {
        let path = |path: &Path| path.display().to_string();
        let own = [
            ("MSB_HOME", path(&self.0)),
            ("MSB_BACKEND", "local".into()),
            ("MSB_CONFIG_PATH", path(&self.0.join("config.json"))),
        ];
        let others = system::ENVIRONMENT.iter().map(|(name, value)| (*name, (*value).into()));
        own.into_iter()
            .chain(others)
            .map(|(name, value)| (name.into(), value))
            .collect()
    }

    fn is_entered(&self) -> bool {
        self.environment()
            .iter()
            .all(|(name, value)| std::env::var(name).is_ok_and(|now| now == *value))
    }

    /// Starts this program anew with that, unless it has it.
    fn enter(&self) -> Result<()> {
        if self.is_entered() {
            return Ok(());
        }
        let mut again = Command::new(std::env::current_exe()?);
        again.args(std::env::args_os().skip(1)).envs(self.environment());
        Err(system::become_(&mut again))
    }

    /// Has the service run by the program that is there now.
    fn start(&self) -> Result<()> {
        let _replaced = system::end_other(&self.0)?;
        self.service().install()
    }

    fn bounds() -> Option<Bounds> {
        let (usual, keeps_free) = (system::usual()?, system::KEEPS_FREE?);
        Some(Bounds { usual, keeps_free })
    }

    /// Answers for each connection, and what Loft says of them.
    async fn answers(
        &self,
        loft: &Loft,
        invitation: Option<String>,
    ) -> Result<(
        impl Fn(Loft) -> Answers + Send + Sync + 'static,
        mpsc::UnboundedReceiver<Word>,
        Arc<Machines<Microsandbox>>,
    )> {
        let folders = Folders::at(&self.0)?;
        let machines = Machines::new(Microsandbox::default(), folders, Self::bounds()).await;
        let machines = Arc::new(machines.map_err(|problem| Problem::said(problem.detail))?);
        let keys = Mutex::new(Keys::of(&self.0.join("key"))?);
        let identity = Arc::new(Identity {
            keys,
            invitation,
            version: VERSION,
            has_runtime: runtime::is_there(&self.0)?,
            home: self.0.clone(),
            is_service: self.service().is_there()?,
        });
        let (words, heard) = mpsc::unbounded_channel();
        let (place, known, all) = (Self(self.0.clone()), Mutex::new(loft.clone()), machines.clone());
        let answers = move |met: Loft| {
            let mut known = known.lock().unwrap_or_else(PoisonError::into_inner);
            // Of one that is not let in yet, nothing is kept.
            if *known != met && place.loft().is_ok_and(|kept| kept.is_some()) {
                place.keep(&met).unwrap_or_else(|problem| eprintln!("{problem}"));
            }
            known.clone_from(&met);
            Answers::new(machines.clone(), identity.clone(), met, words.clone())
        };
        Ok((answers, heard, all))
    }

    /// Deletes all that it has, which nothing uses any more.
    fn clear(&self) -> Result<()> {
        // Without that, it would be of another microsandbox of this user.
        if self.is_entered() {
            runtime::forget()?;
        }
        Folders::at(&self.0)?.delete_elsewhere()?;
        system::delete(&self.0)?;
        // That of all Lofts, which stays if there is another one.
        let _ = self.0.parent().map(std::fs::remove_dir);
        let home = std::env::home_dir().map(|home| home.join(".loft-microsandbox"));
        if let (Some(home), Some(own)) = (home, self.0.file_name()) {
            let elsewhere = elsewhere(&home.join(own));
            gone(std::fs::remove_file(&elsewhere)).map_err(|error| Problem::at(&elsewhere, error))?;
            let _ = std::fs::remove_dir(home);
        }
        Ok(())
    }

    fn end(&self) -> Result<()> {
        // The Task Scheduler would start it again while this goes on.
        if cfg!(windows) {
            self.service().remove()?;
            return self.clear();
        }
        self.clear()?;
        // Ends this process too, if it is the service.
        self.service().remove()
    }
}

async fn connect(
    address: &str,
    pin: Option<String>,
    invitation: Option<String>,
    folder: Option<PathBuf>,
    elsewhere: Elsewhere,
) -> Result<()> {
    if let Some(problem) = system::problem() {
        return Err(Problem::said(problem));
    }
    let place = Place::of(address, folder)?;
    let known = place.loft()?;
    let is_known = known.is_some();
    let loft = Loft {
        address: address.into(),
        // Once it has the key of its Loft, it does not go back to none.
        pin: pin.or(known.and_then(|known| known.pin)),
    };
    let done = settle(&place, &loft, invitation, elsewhere, is_known).await;
    if done.is_err()
        && place.loft()?.is_none()
        && let Err(problem) = place.clear()
    {
        eprintln!("{problem}");
    }
    done
}

/// Puts all of it in its place, and has the service run.
async fn settle(
    place: &Place,
    loft: &Loft,
    invitation: Option<String>,
    elsewhere: Elsewhere,
    is_known: bool,
) -> Result<()> {
    private_folder(&place.0).map_err(|error| Problem::at(&place.0, error))?;
    Folders::choose(&place.0, elsewhere, is_known)?;
    place.enter()?;
    // Of this Loft, which nothing else here calls. So it fits, whichever of both is newer.
    put(&place.program())?;

    // Without them it is connected all the same: Loft says what is missing, and the service tries again.
    if let Err(problem) = runtime::bring(&place.0, loft).await {
        eprintln!("{problem}");
    }
    if invitation.is_some() || !is_known {
        pair(place, loft, invitation).await?;
    }
    place.start()?;
    if runtime::is_there(&place.0)? {
        println!("This server now runs sandboxes for {}.", loft.address);
    } else {
        println!(
            "This server is connected to {}, but {}.",
            loft.address,
            runtime::missing()
        );
    }
    println!(
        "To disconnect it and delete its sandboxes, run: {} remove",
        place.program().display()
    );
    Ok(())
}

/// Has Loft know this server by its key from now on.
async fn pair(place: &Place, loft: &Loft, invitation: Option<String>) -> Result<()> {
    let (answers, mut words, _) = place.answers(loft, invitation).await?;
    let heard = tokio::select! {
        // Only a connection that broke ends this first.
        ended = serve(loft, answers) => {
            ended?;
            None
        }
        heard = timeout(PATIENCE, words.recv()) => heard.ok().flatten(),
    };
    match heard {
        Some(Word::Welcome) => place.keep(loft),
        Some(Word::Refused(why)) => Err(Problem::said(why)),
        _ => Err(Problem::said(format!("{} didn't accept this server", loft.address))),
    }
}

async fn run() -> Result<()> {
    let place = Place::own()?;
    place.enter()?;
    system::keep_log(&place.0.join("log"))?;
    let loft = place
        .loft()?
        .ok_or_else(|| Problem::said("This server isn't connected to a Loft"))?;
    let has_runtime = runtime::is_there(&place.0)?;
    let held = system::hold(&place.0)?;
    update::tidy(&place.0);
    let (answers, words, machines) = place.answers(&loft, None).await?;
    let on = tokio::runtime::Handle::current();
    system::before_shutdown(&place.0, move |ends| on.block_on(machines.end(ends)))?;
    tokio::select! {
        () = stay(loft.clone(), answers, words) => place.end(),
        // Begins anew with them, and tells Loft so.
        () = runtime::come(&place.0, &loft), if !has_runtime => {
            drop(held);
            Err(system::become_(Command::new(place.program()).arg("run")))
        }
    }
}

/// Has the newer one take the place of this program, which `take` has left beside it, or this one again if Loft does not
/// let that in. What runs in the sandboxes goes on.
async fn put_newer() -> Result<()> {
    let place = Place::own()?;
    let start = async |version: &str| update::come_up(&place.0, version, || place.start()).await;
    let note = |problem: &Problem| update::note(&place.0, problem);
    let places = update::places(&place.0);
    let done = places.put_in_place("Loft Microsandbox", VERSION, start, note).await;
    // Whatever kept it from being tried at all.
    if let Err(problem) = &done
        && update::noted(&place.0).is_none()
    {
        note(problem)?;
    }
    done
}

async fn remove() -> Result<()> {
    let place = Place::own()?;
    place.enter()?;
    let _replaced = system::end_other(&place.0)?;
    let loft = place.loft()?.unwrap_or_else(|| Loft::at(""));
    let (answers, ..) = place.answers(&loft, None).await?;
    let done = protocol::Rpcs::leave(&answers(loft.clone())).await;
    done.map_err(|problem| Problem::said(problem.detail))?;
    if let Some(folder) = Folders::at(&place.0)?.away() {
        println!("What is in {} stays, as that isn't there now.", folder.display());
    }
    place.end()?;
    println!(
        "The sandboxes and this program's data are deleted. Remove the server in {} too.",
        loft.address
    );
    Ok(())
}
