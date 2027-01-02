//! The rules for machines, over a library that has them in the memory and breaks where it is told to.
// In a workspace, `clippy.toml` allows them only in the tests themselves, and not in what helps those.
#![allow(clippy::unwrap_used)]

use std::collections::BTreeMap;
use std::path::Path;
use std::sync::Mutex;
use std::time::Duration;

use loft_microsandbox::folders::Folders;
use loft_microsandbox::library::{Change, Library, Most, Result, Status, unavailable};
use loft_microsandbox::machines::{Bounds, Machines, May};
use loft_microsandbox::protocol::{Cost, Kept, MachineId, MachineState, NewMachine, Reason, Together};
use tempfile::TempDir;

/// With what a file begins that Zstandard has compressed, and one as `tar` writes it.
const PACKED: &[u8] = &[0x28, 0xb5, 0x2f, 0xfd, 0];
const PLAIN: &[u8] = b"snapshots";

const GB: u64 = 1024 * 1024 * 1024;

#[derive(Default)]
struct InMemory {
    machines: Mutex<BTreeMap<String, Status>>,
    /// What does not go, or after which this program is cut off.
    broken: Mutex<Option<&'static str>>,
    done: Mutex<Vec<String>>,
    /// Guest files written via `write_file`: `(machine, path, content)`.
    written: Mutex<Vec<(String, String, Vec<u8>)>>,
    /// Of the one that was changed last.
    memory: Mutex<u32>,
    /// Whether it is as on Windows.
    is_windows: bool,
    /// Whether the drives for those that sleep, and for the others, make files smaller by themselves.
    compress: [Option<bool>; 2],
    /// How large a saved one is unpacked, in bytes.
    unpacked: u64,
}

impl InMemory {
    /// Others have their turn in the middle of each.
    async fn step(&self, what: &'static str, name: &str) -> Result<()> {
        if *self.broken.lock().unwrap() == Some(what) {
            return Err(unavailable(what));
        }
        self.done.lock().unwrap().push(format!("{what} {name}"));
        tokio::task::yield_now().await;
        Ok(())
    }

    fn become_(&self, name: &str, status: Status) {
        self.machines.lock().unwrap().insert(name.into(), status);
    }

    fn break_at(&self, what: Option<&'static str>) {
        *self.broken.lock().unwrap() = what;
    }
}

impl Library for InMemory {
    async fn status(&self, name: &str) -> Result<Option<Status>> {
        if *self.broken.lock().unwrap() == Some("status") {
            return Err(unavailable("status"));
        }
        Ok(self.machines.lock().unwrap().get(name).copied())
    }
    async fn names(&self) -> Result<Vec<String>> {
        if *self.broken.lock().unwrap() == Some("names") {
            return Err(unavailable("names"));
        }
        Ok(self.machines.lock().unwrap().keys().cloned().collect())
    }
    async fn create(&self, name: &str, _: &NewMachine, _: Most) -> Result<()> {
        self.step("create", name).await?;
        self.become_(name, Status::Running);
        Ok(())
    }
    fn server(&self) -> Most {
        let memory = if self.is_windows { 0 } else { 4096 };
        Most { cpus: 8, memory }
    }
    fn grows_disk_live(&self) -> bool {
        !self.is_windows
    }
    async fn resize(&self, name: &str, change: Change, most: Option<Most>) -> Result<u32> {
        let how = if most.is_some() { "restart" } else { "resize" };
        if how == "restart" && *self.broken.lock().unwrap() == Some("restart_down") {
            self.become_(name, Status::Down);
            return Err(unavailable("restart_down"));
        }
        self.step(how, name).await?;
        let mut memory = self.memory.lock().unwrap();
        *memory = change.memory.unwrap_or(*memory);
        Ok(*memory)
    }
    async fn start(&self, name: &str) -> Result<()> {
        self.step("start", name).await?;
        self.become_(name, Status::Running);
        Ok(())
    }
    async fn let_go(&self, name: &str) -> Result<()> {
        assert_eq!(
            self.machines.lock().unwrap().get(name).copied(),
            Some(Status::Running),
            "nothing answers in {name}"
        );
        self.step("let_go", name).await
    }
    async fn pause(&self, name: &str) -> Result<()> {
        self.step("pause", name).await?;
        self.become_(name, Status::Paused);
        Ok(())
    }
    async fn resume(&self, name: &str) -> Result<()> {
        self.step("resume", name).await?;
        self.become_(name, Status::Running);
        Ok(())
    }
    fn compresses(&self, folder: &Path) -> Option<bool> {
        self.compress[usize::from(!folder.ends_with("asleep"))]
    }
    async fn save(&self, name: &str, file: &Path, is_packed: bool) -> Result<u64> {
        self.step("save", name).await?;
        std::fs::write(file, if is_packed { PACKED } else { PLAIN }).unwrap();
        if !is_packed {
            // Mostly holes, as on a drive that compresses.
            let plain = std::fs::File::options().write(true).open(file).unwrap();
            plain.set_len(GB).unwrap();
        }
        Ok(self.unpacked)
    }
    async fn restore(&self, name: &str, file: &Path, idle: Duration) -> Result<()> {
        self.step("restore", name).await?;
        assert!(file.exists());
        assert_eq!(idle, Duration::from_secs(90));
        self.become_(name, Status::Running);
        Ok(())
    }
    async fn stop(&self, name: &str) -> Result<()> {
        self.step("stop", name).await?;
        self.become_(name, Status::Down);
        Ok(())
    }
    async fn destroy(&self, name: &str) -> Result<()> {
        self.step("destroy", name).await?;
        self.machines.lock().unwrap().remove(name);
        Ok(())
    }
    async fn write_file(&self, name: &str, path: &str, content: &[u8]) -> Result<()> {
        assert_eq!(
            self.machines.lock().unwrap().get(name).copied(),
            Some(Status::Running),
            "write_file called on non-running machine {name}"
        );
        self.written
            .lock()
            .unwrap()
            .push((name.into(), path.into(), content.to_vec()));
        if *self.broken.lock().unwrap() == Some("write_file") {
            return Err(unavailable("write_file"));
        }
        Ok(())
    }
}

fn id() -> MachineId {
    "one".parse().unwrap()
}

fn new(name: &str, cpus: i64, memory_mb: i64) -> NewMachine {
    NewMachine {
        id: name.parse().unwrap(),
        image: "debian".into(),
        access: None,
        cpus,
        memory_mb,
        disk_mb: Some(2048),
        idle_seconds: 90,
    }
}

async fn with_one() -> (Machines<InMemory>, TempDir) {
    let folder = tempfile::tempdir().unwrap();
    let machines = Machines::new(InMemory::default(), folder.path().into(), None)
        .await
        .unwrap();
    machines.create(&new("one", 1, 512)).await.unwrap();
    (machines, folder)
}

fn state(machines: &BTreeMap<String, MachineState>) -> Option<MachineState> {
    machines.get("one").copied()
}

#[tokio::test]
async fn sleeps_with_its_programs_and_wakes_with_them() {
    let (machines, _folder) = with_one().await;
    assert_eq!(machines.sleep(&id()).await.unwrap(), Kept::Programs);
    assert_eq!(state(&machines.list().await.unwrap()), Some(MachineState::Asleep));
    // Asked once more, as the answer was not heard.
    assert_eq!(machines.sleep(&id()).await.unwrap(), Kept::Programs);
    assert_eq!(machines.be_awake(&id()).await.unwrap_err().reason, Reason::Unavailable);
    machines.wake(&id()).await.unwrap();
    machines.wake(&id()).await.unwrap();
    assert_eq!(state(&machines.list().await.unwrap()), Some(MachineState::Awake));
    let done = machines.library.done.lock().unwrap().join(", ");
    assert_eq!(
        done,
        "create loft-one, let_go loft-one, pause loft-one, save loft-one, destroy loft-one, restore loft-one"
    );
}

#[tokio::test]
async fn sleeps_all_the_same_if_it_does_not_let_go_of_its_caches() {
    let (machines, _folder) = with_one().await;
    machines.library.break_at(Some("let_go"));
    assert_eq!(machines.sleep(&id()).await.unwrap(), Kept::Programs);
    machines.wake(&id()).await.unwrap();

    // Cut off while it is paused.
    machines.library.break_at(Some("destroy"));
    machines.sleep(&id()).await.unwrap_err();
    machines.library.break_at(None);
    assert_eq!(machines.sleep(&id()).await.unwrap(), Kept::Programs);
}

#[tokio::test]
async fn is_stopped_with_its_disk_if_its_memory_cannot_be_saved() {
    let (machines, _folder) = with_one().await;
    machines.library.break_at(Some("save"));
    assert_eq!(machines.sleep(&id()).await.unwrap(), Kept::Disk);
    assert_eq!(state(&machines.list().await.unwrap()), Some(MachineState::Stopped));
    machines.wake(&id()).await.unwrap();
    assert_eq!(state(&machines.list().await.unwrap()), Some(MachineState::Awake));
}

#[tokio::test]
async fn is_never_lost_wherever_it_is_cut_off() {
    for cut in ["pause", "destroy"] {
        let (machines, _folder) = with_one().await;
        machines.library.break_at(Some(cut));
        machines.sleep(&id()).await.unwrap_err();
        machines.library.break_at(None);
        // The machine is there, whatever file is there beside it.
        assert_eq!(
            state(&machines.list().await.unwrap()),
            Some(MachineState::Awake),
            "{cut}"
        );
        machines.wake(&id()).await.unwrap();
        machines.be_awake(&id()).await.unwrap();
        assert_eq!(machines.sleep(&id()).await.unwrap(), Kept::Programs);
        machines.library.break_at(Some("restore"));
        machines.wake(&id()).await.unwrap_err();
        assert_eq!(
            state(&machines.list().await.unwrap()),
            Some(MachineState::Asleep),
            "{cut}"
        );
    }
}

#[tokio::test]
async fn nobody_takes_it_for_gone_who_cannot_look() {
    let (machines, _folder) = with_one().await;
    for broken in ["names", "status"] {
        machines.library.break_at(Some(broken));
        assert_eq!(machines.list().await.unwrap_err().reason, Reason::Unavailable);
    }
    assert_eq!(machines.wake(&id()).await.unwrap_err().reason, Reason::Unavailable);
    machines.library.break_at(None);
    machines.destroy(&id()).await.unwrap();
    machines.destroy(&id()).await.unwrap();
    assert_eq!(machines.wake(&id()).await.unwrap_err().reason, Reason::Missing);
}

#[tokio::test]
async fn says_how_much_of_the_disk_each_takes_whether_it_sleeps_or_not() {
    let (machines, folder) = with_one().await;
    let written = vec![7; 256 * 1024];
    let disk = folder.path().join("sandboxes/loft-one/layers");
    std::fs::create_dir_all(&disk).unwrap();
    assert!(machines.takes(&id()) < 100_000);
    std::fs::write(disk.join("upper.ext4"), &written).unwrap();
    // What is not written does not count, however large its disk is. Windows makes a file so only if it is asked to.
    if cfg!(unix) {
        let empty = std::fs::File::create(disk.join("empty")).unwrap();
        empty.set_len(1 << 34).unwrap();
    }
    let awake = machines.takes(&id());
    assert!((256 * 1024..1_000_000).contains(&awake), "{awake}");
    std::fs::write(folder.path().join("asleep/loft-one.msb"), &written).unwrap();
    assert!(machines.takes(&id()) >= awake + 256 * 1024);
    assert_eq!(machines.takes(&"other".parse().unwrap()), 0);
}

#[tokio::test]
async fn is_compressed_while_it_sleeps_only_where_its_drive_surely_does_not_do_that() {
    for (compress, is_packed, to_wake) in [
        ([Some(false), Some(false)], true, Some(10 * GB)),
        ([Some(false), Some(true)], true, Some(10 * GB)),
        // What is unpacked gets as small there as the file is.
        ([Some(true), Some(true)], false, None),
        ([None, None], false, None),
        ([Some(true), Some(false)], false, Some(GB)),
        ([Some(true), None], false, Some(GB)),
    ] {
        let folder = tempfile::tempdir().unwrap();
        let library = InMemory {
            compress,
            unpacked: 10 * GB,
            ..InMemory::default()
        };
        let machines = Machines::new(library, folder.path().into(), None).await.unwrap();
        machines.create(&new("one", 1, 512)).await.unwrap();
        assert_eq!(machines.to_wake(&id()), None);
        machines.sleep(&id()).await.unwrap();

        let about = std::fs::metadata(folder.path().join("asleep/loft-one.msb")).unwrap();
        assert_eq!(about.len() == PACKED.len() as u64, is_packed, "{compress:?}");

        // As this program starts anew.
        let machines = Machines::new(machines.library, folder.path().into(), None)
            .await
            .unwrap();
        let to_wake = to_wake.unwrap_or_else(|| machines.takes(&id()));
        assert_eq!(machines.to_wake(&id()), Some(to_wake), "{compress:?}");
        machines.wake(&id()).await.unwrap();
        assert_eq!(machines.to_wake(&id()), None);
    }
}

#[tokio::test]
async fn counts_a_compressed_one_whose_size_a_version_from_before_has_written_anew() {
    let (machines, folder) = with_one().await;
    machines.sleep(&id()).await.unwrap();
    let size = folder.path().join("sizes/loft-one");
    let packed = [&PACKED[..4], &[0x20, 5, 0x29, 0, 0], b"hello"].concat();
    std::fs::write(folder.path().join("asleep/loft-one.msb"), packed).unwrap();
    std::fs::write(&size, r#"{"memory":2048}"#).unwrap();

    let machines = Machines::new(machines.library, folder.path().into(), None)
        .await
        .unwrap();
    assert_eq!(machines.to_wake(&id()), Some(5));
    assert!(std::fs::read_to_string(&size).unwrap().contains(r#""memory":2048"#));

    // One that can't be read stays as it is.
    std::fs::write(&size, "{").unwrap();
    let machines = Machines::new(machines.library, folder.path().into(), None)
        .await
        .unwrap();
    assert_eq!(machines.to_wake(&id()), None);
    assert_eq!(std::fs::read_to_string(&size).unwrap(), "{");
}

#[tokio::test]
async fn clears_what_an_end_in_the_middle_has_left() {
    let folder = tempfile::tempdir().unwrap();
    std::fs::create_dir(folder.path().join("asleep")).unwrap();
    let half = folder.path().join("asleep/.loft-one.msb.tmp.1234");
    std::fs::write(&half, "half").unwrap();
    let library = InMemory::default();
    library.become_("archive-stage-1", Status::Down);
    library.become_("somebody-else", Status::Running);
    let machines = Machines::new(library, folder.path().into(), None).await.unwrap();
    assert!(!half.exists());
    assert_eq!(machines.library.names().await.unwrap(), ["somebody-else"]);
    assert!(machines.list().await.unwrap().is_empty());
}

#[tokio::test]
async fn two_servers_of_loft_ask_for_the_same_and_it_is_done_once() {
    let (machines, _folder) = with_one().await;
    let id = id();
    let (one, other) = tokio::join!(machines.sleep(&id), machines.sleep(&id));
    assert_eq!((one.unwrap(), other.unwrap()), (Kept::Programs, Kept::Programs));
    let (one, other) = tokio::join!(machines.wake(&id), machines.wake(&id));
    one.and(other).unwrap();
    // One after the other: the second begins with what the first has left.
    let (slept, woken) = tokio::join!(machines.sleep(&id), machines.wake(&id));
    slept.unwrap();
    woken.unwrap();
    machines.be_awake(&id).await.unwrap();
    let (one, other) = tokio::join!(machines.destroy(&id), machines.destroy(&id));
    one.and(other).unwrap();
    let done = machines
        .library
        .done
        .lock()
        .unwrap()
        .join(", ")
        .replace(" loft-one", "");
    let once = "create, let_go, pause, save, destroy, restore, let_go, pause, save, destroy, restore, destroy";
    assert_eq!(done, once);
}

const fn memory(memory: u32) -> Change {
    Change {
        cpus: None,
        memory: Some(memory),
        disk: None,
    }
}

const fn disk(disk: u32) -> Change {
    Change {
        cpus: None,
        memory: None,
        disk: Some(disk),
    }
}

/// What was done since then.
fn done(machines: &Machines<InMemory>) -> String {
    let done = std::mem::take(&mut *machines.library.done.lock().unwrap());
    done.join(", ").replace(" loft-one", "")
}

#[tokio::test]
async fn grows_and_shrinks_while_it_runs_within_what_its_server_has() {
    let (machines, _folder) = with_one().await;
    done(&machines);
    let one = id();
    assert_eq!(machines.resize(&one, memory(4096), May::Ask).await.unwrap(), Cost::Live);
    assert_eq!(done(&machines), "");
    for change in [memory(4096), memory(512), disk(4096)] {
        assert_eq!(machines.resize(&one, change, May::Live).await.unwrap(), Cost::Live);
    }
    assert_eq!(done(&machines), "resize, resize, resize");
    // More than the server has, or less than it was started with.
    for change in [memory(8192), memory(256)] {
        assert_eq!(machines.resize(&one, change, May::Live).await.unwrap(), Cost::Restart);
        assert_eq!(done(&machines), "");
    }
    assert_eq!(
        machines.resize(&one, memory(256), May::Restart).await.unwrap(),
        Cost::Restart
    );
    // It was started with that now.
    assert_eq!(machines.resize(&one, memory(256), May::Live).await.unwrap(), Cost::Live);
    assert_eq!(done(&machines), "restart, resize");
}

#[tokio::test]
async fn has_a_disk_that_only_grows() {
    let (machines, _folder) = with_one().await;
    done(&machines);
    let smaller = machines.resize(&id(), disk(1024), May::Restart).await;
    assert_eq!(smaller.unwrap_err().reason, Reason::Refused);
    // Asked once more, as the answer was not heard.
    assert_eq!(machines.resize(&id(), disk(2048), May::Live).await.unwrap(), Cost::Live);
    assert_eq!(done(&machines), "");
}

#[tokio::test]
async fn gets_its_size_as_it_wakes_if_it_sleeps() {
    let (machines, _folder) = with_one().await;
    machines.sleep(&id()).await.unwrap();
    done(&machines);
    assert_eq!(
        machines.resize(&id(), memory(1024), May::Live).await.unwrap(),
        Cost::Live
    );
    assert_eq!(machines.resize(&id(), disk(4096), May::Live).await.unwrap(), Cost::Live);
    assert_eq!(done(&machines), "");
    machines.wake(&id()).await.unwrap();
    assert_eq!(done(&machines), "restore, resize");
    machines.sleep(&id()).await.unwrap();
    machines.wake(&id()).await.unwrap();
    assert_eq!(done(&machines), "let_go, pause, save, destroy, restore");
    let smaller = machines.resize(&id(), disk(3072), May::Live).await;
    assert_eq!(smaller.unwrap_err().reason, Reason::Refused);
}

#[tokio::test]
async fn starts_one_anew_that_is_from_before_sizes_were_kept() {
    let (machines, folder) = with_one().await;
    std::fs::remove_file(folder.path().join("sizes/loft-one")).unwrap();
    done(&machines);
    // Its disk is larger than what others have at first.
    assert_eq!(
        machines.resize(&id(), disk(64 * 1024), May::Live).await.unwrap(),
        Cost::Live
    );
    assert_eq!(
        machines.resize(&id(), memory(1024), May::Live).await.unwrap(),
        Cost::Restart
    );
    assert_eq!(
        machines.resize(&id(), memory(1024), May::Restart).await.unwrap(),
        Cost::Restart
    );
    assert_eq!(
        machines.resize(&id(), memory(2048), May::Live).await.unwrap(),
        Cost::Live
    );
    assert_eq!(done(&machines), "resize, restart, resize");
}

const NONE: Together = Together {
    cpus: None,
    memory_mb: None,
    disk_gb: None,
};

/// On somebody's own computer, which has 4 CPUs and 4 GB for all of them.
#[tokio::test]
async fn takes_none_for_gone_while_their_drive_is_away() {
    let (home, drive) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let folders = Folders {
        asleep: drive.path().join("ab12/asleep"),
        ..Folders::from(home.path())
    };
    std::fs::create_dir_all(&folders.asleep).unwrap();
    let start = || Machines::new(InMemory::default(), folders.clone(), None);
    let machines = start().await.unwrap();
    machines.create(&new("one", 1, 512)).await.unwrap();
    machines.sleep(&id()).await.unwrap();

    let (there, away) = (drive.path().join("ab12"), drive.path().join("away"));
    std::fs::rename(&there, &away).unwrap();
    // As after a restart of the server, before its drives are there.
    let machines = start().await.unwrap();
    assert_eq!(machines.list().await.unwrap_err().reason, Reason::Unavailable);
    assert_eq!(machines.wake(&id()).await.unwrap_err().reason, Reason::Unavailable);
    assert_eq!(machines.destroy(&id()).await.unwrap_err().reason, Reason::Unavailable);
    assert!(machines.create(&new("two", 1, 512)).await.is_err());
    assert!(!there.exists());
    machines.library.become_("loft-three", Status::Running);
    machines.destroy_all().await.unwrap();
    assert!(machines.library.names().await.unwrap().is_empty());

    std::fs::rename(&away, &there).unwrap();
    assert_eq!(machines.list().await.unwrap()["one"], MachineState::Asleep);
    machines.wake(&id()).await.unwrap();
}

async fn on_computer(keeps_free: u64) -> (Machines<InMemory>, TempDir) {
    let folder = tempfile::tempdir().unwrap();
    let library = InMemory {
        is_windows: true,
        ..InMemory::default()
    };
    let usual = Together {
        cpus: Some(4),
        memory_mb: Some(4096),
        disk_gb: None,
    };
    let bounds = Bounds { usual, keeps_free };
    let machines = Machines::new(library, folder.path().into(), Some(bounds))
        .await
        .unwrap();
    (machines, folder)
}

#[tokio::test]
async fn has_no_more_awake_together_than_a_computer_has_for_them() {
    let (machines, _folder) = on_computer(0).await;
    // At once, as two threads ask for them.
    let (first, second) = (new("one", 2, 2048), new("two", 1, 2048));
    let (one, two) = tokio::join!(machines.create(&first), machines.create(&second));
    one.and(two).unwrap();
    let full = machines.create(&new("three", 1, 512)).await.unwrap_err();
    assert_eq!(full.reason, Reason::Refused);
    assert!(
        full.detail.contains("4.5 GB of memory together, and the limit is 4 GB"),
        "{}",
        full.detail
    );
    // One that sleeps leaves its place, and gets it again only if it is still there.
    machines.sleep(&id()).await.unwrap();
    machines.create(&new("three", 3, 2048)).await.unwrap();
    assert_eq!(machines.wake(&id()).await.unwrap_err().reason, Reason::Refused);
    assert_eq!(state(&machines.list().await.unwrap()), Some(MachineState::Asleep));
    machines.destroy(&"three".parse().unwrap()).await.unwrap();
    machines.wake(&id()).await.unwrap();
}

#[tokio::test]
async fn never_lets_two_have_the_last_place_that_there_is() {
    let (machines, _folder) = on_computer(0).await;
    machines.create(&new("one", 1, 2048)).await.unwrap();
    let (last, too_many) = (new("two", 1, 2048), new("three", 1, 2048));
    let (one, other) = tokio::join!(machines.create(&last), machines.create(&too_many));
    assert_eq!([one, other].iter().filter(|done| done.is_ok()).count(), 1);
}

#[tokio::test]
async fn goes_by_what_a_person_lets_them_have_together() {
    let (machines, _folder) = on_computer(0).await;
    machines.create(&new("one", 2, 1024)).await.unwrap();
    machines.limit(Together { cpus: Some(2), ..NONE });
    let refused = machines.create(&new("two", 1, 512)).await.unwrap_err();
    assert!(
        refused.detail.contains("3 CPUs together, and the limit is 2"),
        "{}",
        refused.detail
    );
    // Its own place counts once, and what is not said is as usual.
    assert_eq!(
        machines.resize(&id(), memory(4096), May::Restart).await.unwrap(),
        Cost::Restart
    );
    let refused = machines.resize(&id(), memory(5120), May::Restart).await.unwrap_err();
    assert_eq!(refused.reason, Reason::Refused);
}

#[tokio::test]
async fn makes_no_new_one_on_a_drive_that_is_almost_full_and_says_so_before() {
    let (machines, _folder) = on_computer(u64::MAX).await;
    let refused = machines.create(&new("one", 1, 512)).await.unwrap_err();
    assert!(refused.detail.contains("almost full"), "{}", refused.detail);
    assert!(machines.trouble().unwrap().contains("almost full"));

    let (machines, folder) = on_computer(0).await;
    machines.create(&new("one", 1, 512)).await.unwrap();
    machines.limit(Together {
        disk_gb: Some(1),
        ..NONE
    });
    assert_eq!(machines.trouble(), None);
    // As large as the limit, and next to nothing of it is written: that is no reason. Windows makes a file so only if it is
    // asked to, as microsandbox does for its disks.
    if cfg!(unix) {
        let disk = std::fs::File::create(folder.path().join("disk")).unwrap();
        disk.set_len(1024 * 1024 * 1024).unwrap();
        assert_eq!(machines.trouble(), None);
    }
    machines.limit(Together {
        disk_gb: Some(0),
        ..NONE
    });
    assert!(machines.trouble().is_some());
    assert_eq!(
        machines.create(&new("two", 1, 512)).await.unwrap_err().reason,
        Reason::Refused
    );
}

#[tokio::test]
async fn wakes_none_that_has_no_room_once_it_is_unpacked() {
    let (mut machines, folder) = on_computer(0).await;
    machines.library.compress = [Some(false); 2];
    machines.library.unpacked = 1 << 60;
    machines.create(&new("one", 1, 512)).await.unwrap();
    machines.sleep(&id()).await.unwrap();
    let full = machines.wake(&id()).await.unwrap_err();
    assert_eq!(full.reason, Reason::Refused);
    assert!(full.detail.contains("It needs 1073741826 GB"), "{}", full.detail);
    assert_eq!(state(&machines.list().await.unwrap()), Some(MachineState::Asleep));

    // Without a size that can be read, it goes by the file itself.
    let packed = [&PACKED[..4], &[0x20, 5, 0x29, 0, 0], b"hello"].concat();
    std::fs::write(folder.path().join("asleep/loft-one.msb"), packed).unwrap();
    std::fs::write(folder.path().join("sizes/loft-one"), "{").unwrap();
    machines.wake(&id()).await.unwrap();
}

#[tokio::test]
async fn grows_a_disk_only_with_a_restart_where_it_would_break_otherwise() {
    let (machines, _folder) = on_computer(0).await;
    machines.create(&new("one", 1, 512)).await.unwrap();
    done(&machines);
    for may in [May::Ask, May::Live] {
        assert_eq!(machines.resize(&id(), disk(4096), may).await.unwrap(), Cost::Restart);
    }
    assert_eq!(done(&machines), "");
    assert_eq!(
        machines.resize(&id(), disk(4096), May::Restart).await.unwrap(),
        Cost::Restart
    );
    assert_eq!(done(&machines), "restart");
    // The same for one that sleeps, as it wakes.
    machines.sleep(&id()).await.unwrap();
    machines.resize(&id(), disk(8192), May::Restart).await.unwrap();
    done(&machines);
    machines.wake(&id()).await.unwrap();
    assert_eq!(done(&machines), "restore, restart");
}

#[tokio::test]
async fn stops_all_before_the_computer_ends_and_begins_none_until_it_is_known_that_it_does_not() {
    let (machines, _folder) = on_computer(0).await;
    for name in ["one", "two"] {
        machines.create(&new(name, 1, 512)).await.unwrap();
    }
    machines.library.become_("loft-two", Status::Paused);
    machines.end(true).await;
    let stopped = machines.list().await.unwrap();
    assert!(stopped.values().all(|state| *state == MachineState::Stopped));
    assert_eq!(machines.wake(&id()).await.unwrap_err().reason, Reason::Unavailable);
    machines.end(false).await;
    machines.wake(&id()).await.unwrap();
}

fn written(machines: &Machines<InMemory>) -> Vec<(String, String, Vec<u8>)> {
    std::mem::take(&mut *machines.library.written.lock().unwrap())
}

#[tokio::test]
async fn enables_memory_overcommit_when_a_machine_boots_wakes_or_restarts() {
    let overcommit = || {
        vec![(
            "loft-one".into(),
            "/proc/sys/vm/overcommit_memory".into(),
            b"1\n".to_vec(),
        )]
    };

    let (machines, _folder) = with_one().await;
    assert_eq!(written(&machines), overcommit());

    // Live resize keeps the guest kernel running, so no rewrite is needed.
    assert_eq!(
        machines.resize(&id(), memory(4096), May::Live).await.unwrap(),
        Cost::Live
    );
    assert!(written(&machines).is_empty());

    // Restarting to resize boots a fresh guest kernel and enables overcommit again.
    assert_eq!(
        machines.resize(&id(), memory(256), May::Restart).await.unwrap(),
        Cost::Restart
    );
    assert_eq!(written(&machines), overcommit());

    // Waking from an asleep archive enables overcommit (covers checkpoints from before this change).
    assert_eq!(machines.sleep(&id()).await.unwrap(), Kept::Programs);
    machines.wake(&id()).await.unwrap();
    assert_eq!(written(&machines), overcommit());

    // Resizing a stopped machine must not write into it; waking it from disk enables overcommit.
    machines.library.break_at(Some("save"));
    assert_eq!(machines.sleep(&id()).await.unwrap(), Kept::Disk);
    machines.library.break_at(None);
    assert_eq!(
        machines.resize(&id(), memory(1024), May::Restart).await.unwrap(),
        Cost::Live
    );
    assert!(written(&machines).is_empty());
    machines.wake(&id()).await.unwrap();
    assert_eq!(written(&machines), overcommit());

    // Waking with a due restart resize writes overcommit once on the restarted guest.
    assert_eq!(machines.sleep(&id()).await.unwrap(), Kept::Programs);
    assert_eq!(
        machines.resize(&id(), memory(512), May::Restart).await.unwrap(),
        Cost::Restart
    );
    machines.wake(&id()).await.unwrap();
    assert_eq!(written(&machines), overcommit());
}

#[tokio::test]
async fn starts_and_wakes_even_if_memory_overcommit_cannot_be_written() {
    let folder = tempfile::tempdir().unwrap();
    let library = InMemory::default();
    library.break_at(Some("write_file"));
    let machines = Machines::new(library, folder.path().into(), None).await.unwrap();

    machines.create(&new("one", 1, 512)).await.unwrap();
    assert_eq!(state(&machines.list().await.unwrap()), Some(MachineState::Awake));

    assert_eq!(machines.sleep(&id()).await.unwrap(), Kept::Programs);
    machines.wake(&id()).await.unwrap();
    assert_eq!(state(&machines.list().await.unwrap()), Some(MachineState::Awake));

    assert_eq!(
        machines.resize(&id(), memory(256), May::Restart).await.unwrap(),
        Cost::Restart
    );
    assert_eq!(state(&machines.list().await.unwrap()), Some(MachineState::Awake));
    assert_eq!(written(&machines).len(), 3);
}

#[tokio::test]
async fn handles_failed_restart_resize_by_resulting_guest_state() {
    let overcommit = || {
        vec![(
            "loft-one".into(),
            "/proc/sys/vm/overcommit_memory".into(),
            b"1\n".to_vec(),
        )]
    };

    let (machines, _folder) = with_one().await;
    written(&machines);

    // Direct restart resize fails after microsandbox rolls back and boots the previous config: still configures the fresh guest once.
    machines.library.break_at(Some("restart"));
    assert_eq!(
        machines
            .resize(&id(), memory(256), May::Restart)
            .await
            .unwrap_err()
            .reason,
        Reason::Unavailable
    );
    assert_eq!(written(&machines), overcommit());

    // Direct restart resize fails and leaves the guest stopped: never calls write_file (which would boot it).
    machines.library.break_at(Some("restart_down"));
    assert_eq!(
        machines
            .resize(&id(), memory(256), May::Restart)
            .await
            .unwrap_err()
            .reason,
        Reason::Unavailable
    );
    assert!(written(&machines).is_empty());

    // Wake it back up, then queue a restart resize while asleep.
    machines.library.break_at(None);
    machines.wake(&id()).await.unwrap();
    written(&machines);
    assert_eq!(machines.sleep(&id()).await.unwrap(), Kept::Programs);
    assert_eq!(
        machines.resize(&id(), memory(256), May::Restart).await.unwrap(),
        Cost::Restart
    );

    // Deferred restart on wake fails and leaves the guest stopped: wake must not call write_file.
    machines.library.break_at(Some("restart_down"));
    machines.wake(&id()).await.unwrap();
    assert!(written(&machines).is_empty());

    // Deferred restart on wake fails while guest stays running (rollback): configured once, not twice.
    machines.library.break_at(None);
    machines.wake(&id()).await.unwrap();
    written(&machines);
    assert_eq!(machines.sleep(&id()).await.unwrap(), Kept::Programs);
    assert_eq!(
        machines.resize(&id(), memory(128), May::Restart).await.unwrap(),
        Cost::Restart
    );
    machines.library.break_at(Some("restart"));
    machines.wake(&id()).await.unwrap();
    assert_eq!(written(&machines), overcommit());
}
