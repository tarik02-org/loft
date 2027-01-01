//! How the system does that a program is on: its processor, its memory, and the room on its disks.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use sysinfo::{CpuRefreshKind, MINIMUM_CPU_UPDATE_INTERVAL, MemoryRefreshKind, RefreshKind, System};

/// `Vitals` in `packages/domain/src/Vitals.ts`, as the server reads it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Vitals {
    /// `macOS 27.2`.
    pub system: String,
    /// In milliseconds since the epoch.
    pub started_at: Option<u64>,
    pub processor: Processor,
    /// Windows has none.
    pub load: Option<Load>,
    pub memory: Memory,
    /// That of the first folder first, and each once.
    pub disks: Vec<Disk>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Processor {
    /// Of all of it, from 0 to 1.
    pub used: f64,
    pub threads: u32,
}

/// The mean of so many minutes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Load {
    pub one: f64,
    pub five: f64,
    pub fifteen: f64,
}

/// In bytes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Memory {
    pub used: u64,
    pub size: u64,
}

/// In bytes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Disk {
    /// The first of the folders that are on it.
    pub folder: String,
    pub free: u64,
    pub size: u64,
}

/// A folder, and what it is called where the numbers are read.
pub type Named = (String, PathBuf);

/// The home folder of whoever this program runs as.
pub fn home() -> Option<Named> {
    std::env::home_dir().map(|path| ("~".into(), path))
}

/// How much memory there is, in bytes.
pub fn memory() -> u64 {
    let ram = MemoryRefreshKind::nothing().with_ram();
    System::new_with_specifics(RefreshKind::nothing().with_memory(ram)).map_or(0, |system| system.total_memory())
}

/// It takes as long as it takes to see what the processor does.
pub async fn measure(folders: Vec<Named>) -> Vitals {
    let of_processor = CpuRefreshKind::nothing().with_usage();
    let mut system = System::new_with_specifics(
        RefreshKind::nothing()
            .with_cpu(of_processor)
            .with_memory(MemoryRefreshKind::nothing().with_ram()),
    )
    .ok();
    if let Some(system) = &mut system {
        tokio::time::sleep(MINIMUM_CPU_UPDATE_INTERVAL * 2).await;
        system.refresh_cpu_specifics(of_processor);
    }
    let system = system.as_ref();
    Vitals {
        system: System::long_os_version().unwrap_or_else(|_| std::env::consts::OS.into()),
        started_at: System::boot_time()
            .ok()
            .filter(|seconds| *seconds > 0)
            .map(|seconds| seconds * 1000),
        processor: Processor {
            used: system.map_or(0.0, |system| {
                f64::from(system.global_cpu_usage() / 100.0).clamp(0.0, 1.0)
            }),
            threads: u32::try_from(system.map_or(0, |system| system.cpus().len())).unwrap_or(u32::MAX),
        },
        load: (!cfg!(windows))
            .then(System::load_average)
            .and_then(Result::ok)
            .map(|load| Load {
                one: load.one,
                five: load.five,
                fifteen: load.fifteen,
            }),
        memory: Memory {
            used: system.map_or(0, System::used_memory),
            size: system.map_or(0, System::total_memory),
        },
        disks: disks(folders),
    }
}

/// How much is free where a folder is, in bytes.
pub fn free(folder: &Path) -> Option<u64> {
    room(folder).map(|(_, free, _)| free)
}

/// Whether two folders are on one volume.
pub fn is_same_volume(one: &Path, other: &Path) -> bool {
    let volume = |folder| room(folder).map(|(volume, ..)| volume);
    volume(one) == volume(other)
}

/// Those that cannot be read are left out.
fn disks(folders: Vec<Named>) -> Vec<Disk> {
    let mut seen = Vec::new();
    folders
        .into_iter()
        .filter_map(|(folder, path)| {
            let (volume, free, size) = room(&path)?;
            if size == 0 || seen.contains(&volume) {
                return None;
            }
            seen.push(volume);
            Some(Disk { folder, free, size })
        })
        .collect()
}

/// The volume that a folder is on, with how much is free there and how much there is.
#[cfg(unix)]
fn room(path: &Path) -> Option<(u64, u64, u64)> {
    use std::os::unix::fs::MetadataExt;

    let volume = std::fs::metadata(path).ok()?.dev();
    let room = rustix::fs::statvfs(path).ok()?;
    let bytes = |blocks: u64| blocks.saturating_mul(room.f_frsize);
    Some((volume, bytes(room.f_bavail), bytes(room.f_blocks)))
}

#[cfg(windows)]
fn room(path: &Path) -> Option<(PathBuf, u64, u64)> {
    let disks =
        sysinfo::Disks::new_with_refreshed_list_specifics(sysinfo::DiskRefreshKind::nothing().with_storage()).ok()?;
    let of_path = disks.iter().filter(|disk| path.starts_with(disk.mount_point()));
    // A volume may be in a folder of another one.
    let disk = of_path.max_by_key(|disk| disk.mount_point().components().count())?;
    Some((
        disk.mount_point().to_owned(),
        disk.available_space(),
        disk.total_space(),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn says_how_this_system_does_with_each_volume_once() {
        let root = tempfile::tempdir().unwrap();
        let folders = [
            ("~", root.path().to_owned()),
            ("again", root.path().to_owned()),
            ("gone", "/none/such".into()),
        ];
        let vitals = measure(folders.map(|(name, path)| (name.to_owned(), path)).into()).await;
        assert!((0.0..=1.0).contains(&vitals.processor.used));
        assert!(vitals.processor.threads > 0);
        assert!(vitals.memory.used > 0 && vitals.memory.used <= vitals.memory.size);
        assert!(vitals.started_at.is_some());
        let [disk] = &vitals.disks[..] else {
            panic!("{:?}", vitals.disks)
        };
        assert_eq!(disk.folder, "~");
        assert!(disk.free <= disk.size);
    }
}
