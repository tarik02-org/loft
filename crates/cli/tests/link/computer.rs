//! A computer of its own for a test: new folders, with decoys beside those that are chosen.

use std::path::PathBuf;
use std::process::{Child, Command, Output, Stdio};

use tempfile::TempDir;

use crate::loft::{Loft, within};

pub struct Computer {
    pub root: PathBuf,
    /// Chosen to work in, chosen to read, and not chosen.
    pub work: PathBuf,
    pub book: PathBuf,
    pub secret: PathBuf,
    keeper: Option<Child>,
    _folder: TempDir,
}

impl Computer {
    /// Knows its Loft, and runs.
    pub fn new(loft: &Loft) -> Self {
        // Short, as pi-env has its sockets in it. On Linux what is in the sandbox has a /tmp of its own, where it may
        // write wherever it wants to.
        let is_mac = cfg!(target_os = "macos");
        let below = if is_mac {
            "/tmp".into()
        } else {
            std::env::home_dir().unwrap()
        };
        let folder = tempfile::Builder::new().prefix("ll-").tempdir_in(below).unwrap();
        let root = loft_resident::files::real(folder.path()).unwrap();
        let [work, book, secret] = ["work", "book", "secret"].map(|name| root.join(name));
        for path in [&work, &book, &secret] {
            std::fs::create_dir(path).unwrap();
            std::fs::write(path.join("there.txt"), "DECOY").unwrap();
        }
        let mut computer = Self {
            root,
            work,
            book,
            secret,
            keeper: None,
            _folder: folder,
        };
        computer.says(&["connect", &loft.origin(), "--name", "test", "--no-service"]);
        computer.says(&["allow", computer.work.to_str().unwrap()]);
        computer.says(&["allow", computer.book.to_str().unwrap(), "--read"]);
        computer.start();
        computer
    }

    /// The folder of the program, and that of the link in it.
    pub fn home(&self) -> PathBuf {
        self.root.join("own")
    }

    pub fn own(&self) -> PathBuf {
        self.home().join("link")
    }

    pub fn command(&self) -> Command {
        // Those for Windows are built on Linux, and run where the program has another place.
        let program = std::env::var_os("LOFT_TEST_PROGRAM").unwrap_or(env!("CARGO_BIN_EXE_loft").into());
        let mut command = Command::new(program);
        command
            .env("LOFT_HOME", self.home())
            .env("HOME", &self.root)
            .env("USERPROFILE", &self.root)
            .arg("link")
            .stdin(Stdio::null());
        command
    }

    pub fn start(&mut self) {
        self.keeper = Some(self.command().args(["run"]).spawn().unwrap());
    }

    /// As a crash does: it has no time to put anything in order.
    pub fn kill(&mut self) {
        let mut keeper = self.keeper.take().unwrap();
        keeper.kill().unwrap();
        keeper.wait().unwrap();
    }

    pub async fn has_ended(&mut self) {
        let keeper = self.keeper.as_mut().unwrap();
        within("the end of the program", async {
            while keeper.try_wait().unwrap().is_none() {
                tokio::time::sleep(std::time::Duration::from_millis(20)).await;
            }
        })
        .await;
    }

    pub fn tries(&self, words: &[&str]) -> Output {
        self.command().args(words).output().unwrap()
    }

    pub fn says(&self, words: &[&str]) -> String {
        let done = self.tries(words);
        assert!(
            done.status.success(),
            "{words:?}: {}",
            String::from_utf8_lossy(&done.stderr)
        );
        String::from_utf8(done.stdout).unwrap()
    }
}

impl Drop for Computer {
    fn drop(&mut self) {
        if std::thread::panicking() {
            let status = self.tries(&["status"]);
            eprintln!("{}", String::from_utf8_lossy(&status.stdout));
            for log in ["run/log", "tmp/door.log"] {
                eprintln!("{log}: {:?}", std::fs::read_to_string(self.own().join(log)));
            }
        }
        // The sandbox lives on without the keeper, as it is made to.
        let _ = self.tries(&["stop"]);
        if let Some(mut keeper) = self.keeper.take() {
            let _ = keeper.kill();
            let _ = keeper.wait();
        }
    }
}
