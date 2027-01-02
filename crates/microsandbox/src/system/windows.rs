//! Somebody's own computer, with the Windows Hypervisor Platform and the Task Scheduler.
#![allow(unsafe_code, reason = "Windows has no other way to be asked this")]

use std::fs::File;
use std::io::{Read, Seek, Write};
use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
use std::os::windows::io::IntoRawHandle;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::OnceLock;
use std::time::Duration;

use loft_resident::problem::{Problem, Result};
use microsandbox::setup::{ENABLE_HYPERVISOR_PLATFORM_COMMAND, verify_windows_host_prerequisites};
use windows::Win32::Foundation::{GetLastError, HANDLE, HWND, LPARAM, LRESULT, NO_ERROR, SetLastError, WPARAM};
use windows::Win32::Storage::FileSystem::{
    FILE_ATTRIBUTE_COMPRESSED, GetCompressedFileSizeW, GetVolumeInformationW, GetVolumePathNameW, INVALID_FILE_SIZE,
};
use windows::Win32::System::Console::{STD_ERROR_HANDLE, SetStdHandle};
use windows::Win32::System::Shutdown::{ShutdownBlockReasonCreate, ShutdownBlockReasonDestroy};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DispatchMessageW, GetMessageW, MSG, RegisterClassW, WINDOW_EX_STYLE,
    WM_ENDSESSION, WM_QUERYENDSESSION, WNDCLASSW, WS_OVERLAPPED,
};
use windows::core::{HSTRING, PCWSTR, w};

use super::{Held, KEEPS_FREE_FOR_A_PERSON, half};
use crate::protocol::Together;

/// Longer ones leave too little of the 260 letters that a path may have.
pub const LONGEST_FOLDER: usize = 120;
pub const LONGEST_ELSEWHERE: usize = 130;
/// Without the first, Linux takes the clock of the processor for a wrong one at about every third start, and goes by one
/// that stands still while nothing happens. `clock` in `library.rs` looks whether it is heard.
pub const ENVIRONMENT: &[(&str, &str)] = &[("MSB_KRUN_KERNEL_CMDLINE", "tsc=reliable")];
pub const KEEPS_FREE: Option<u64> = Some(KEEPS_FREE_FOR_A_PERSON);

/// With a console of its own, which nobody sees.
const NO_WINDOW: u32 = 0x0800_0000;
/// Others may look into it, and nobody else may write.
const ONLY_READ: u32 = 1;
/// So long another one of this program may take to be gone.
const GOES: Duration = Duration::from_secs(10);
const LONGEST_LOG: u64 = 1024 * 1024;

/// A tool of Windows, and not one of that name that is somewhere in `PATH`.
fn tool(name: &str) -> Command {
    let windows = std::env::var_os("SystemRoot").map_or_else(|| "C:\\Windows".into(), PathBuf::from);
    let mut command = Command::new(windows.join("System32").join(name));
    command.creation_flags(NO_WINDOW).stdin(Stdio::null());
    command
}

fn done(command: &mut Command) -> Result<()> {
    let name = command.get_program().to_string_lossy().into_owned();
    let said = command
        .output()
        .map_err(|error| Problem::said(format!("{name}: {error}")))?;
    if said.status.success() {
        return Ok(());
    }
    let why = String::from_utf8_lossy(&said.stderr).trim().to_owned();
    Err(Problem::said(format!("{name}: {why}")))
}

/// Why no machine can run here.
pub fn problem() -> Option<String> {
    let error = verify_windows_host_prerequisites().err()?;
    Some(format!(
        "The Windows Hypervisor Platform is off ({}). Turn it on in a PowerShell of an administrator with “{ENABLE_HYPERVISOR_PLATFORM_COMMAND}”, and restart Windows",
        error.cause()
    ))
}

pub fn name() -> String {
    std::env::var("COMPUTERNAME").unwrap_or_else(|_| "Windows".into())
}

/// Windows sets the memory of a machine aside as that starts, whether it uses it or not.
pub fn usual() -> Option<Together> {
    Some(half())
}

/// Has another program do what this process was to do, which ends as that does. Answers only if that does not go.
pub fn become_(command: &mut Command) -> Problem {
    match command.status() {
        Ok(status) => std::process::exit(status.code().unwrap_or(1)),
        Err(error) => error.into(),
    }
}

/// Has a program go on when this one ends, with its console.
pub fn set_apart(command: &mut tokio::process::Command) {
    command.creation_flags(NO_WINDOW);
}

/// Has all that this process says of problems go to a file, as the Task Scheduler keeps nothing of it. It is opened here,
/// and not by `cmd`: that would hand it on to the machines, which live longer.
pub fn keep_log(log: &Path) -> Result<()> {
    let at = |error| Problem::at(log, error);
    let mut file = File::options().append(true).create(true).open(log).map_err(at)?;
    if file.metadata().is_ok_and(|about| about.len() > LONGEST_LOG) {
        file = File::create(log).map_err(at)?;
    }
    // SAFETY: the file is open, and stays open for as long as this process is there.
    unsafe { SetStdHandle(STD_ERROR_HANDLE, HANDLE(file.into_raw_handle())) }.map_err(|error| at(error.into()))
}

fn mark(home: &Path) -> PathBuf {
    home.join("running")
}

fn held(home: &Path) -> std::io::Result<File> {
    let mut options = File::options();
    options.read(true).write(true).create(true).share_mode(ONLY_READ);
    options.open(mark(home))
}

/// Says that this is the one that runs.
pub fn hold(home: &Path) -> Result<Held> {
    let mut file = held(home).map_err(|_| Problem::said("Loft Microsandbox is running already"))?;
    file.set_len(0)?;
    file.rewind()?;
    write!(file, "{}", std::process::id())?;
    file.flush()?;
    Ok(Held(Some(file)))
}

/// Ends the one that runs. The Task Scheduler ends only what it has started itself, and that is `conhost`. The machines go
/// on.
pub fn end_other(home: &Path) -> Result<Held> {
    if !mark(home).exists() || held(home).is_ok() {
        return Ok(Held(None));
    }
    // Whoever holds it has written this, and is there still.
    let mut process = String::new();
    File::options()
        .read(true)
        .share_mode(ONLY_READ | 2)
        .open(mark(home))?
        .read_to_string(&mut process)?;
    done(tool("taskkill.exe").args(["/F", "/PID", process.trim()]))?;
    let since = std::time::Instant::now();
    while held(home).is_err() {
        if since.elapsed() > GOES {
            return Err(Problem::said("Loft Microsandbox is running and doesn't end"));
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    Ok(Held(None))
}

/// Lets nobody else in. Outside of the folder of a user, others may write in all that is new.
pub fn make_private(folder: &Path) -> Result<()> {
    let of = |name: &str| std::env::var(name).map_err(|_| Problem::said(format!("Windows doesn't set {name}")));
    let user = format!("{}\\{}", of("USERDOMAIN")?, of("USERNAME")?);
    let all = [user.as_str(), "*S-1-5-18", "*S-1-5-32-544"].map(|who| format!("{who}:(OI)(CI)F"));
    done(
        tool("icacls.exe")
            .arg(folder)
            .args(["/inheritance:r", "/grant:r"])
            .args(all),
    )
}

/// With this program, which Windows deletes only once it has ended: so the last of it is left to another one.
pub fn delete(home: &Path) -> Result<()> {
    let _ = std::fs::remove_dir_all(home);
    if !home.exists() {
        return Ok(());
    }
    let home = home.display();
    let wait = "ping.exe -n 2 127.0.0.1 >nul";
    let line =
        format!("/d /s /c \"for /l %i in (1,1,60) do @if exist \"{home}\" ({wait} & rmdir /s /q \"{home}\" 2>nul)\"");
    let mut last = tool("cmd.exe");
    last.raw_arg(line).stdout(Stdio::null()).stderr(Stdio::null());
    last.current_dir(std::env::temp_dir()).spawn()?;
    Ok(())
}

/// Shared memory goes with the last who has it.
pub fn forget(_name: &str) -> Result<()> {
    Ok(())
}

/// How much of the disk a file takes, in bytes. Most of a disk of a machine is not written.
pub fn taken(file: &Path) -> std::io::Result<u64> {
    let mut high = 0;
    // SAFETY: a text that ends with a zero, and a place for the answer. Without an error, nothing says that there was none.
    let (low, error) = unsafe {
        SetLastError(NO_ERROR);
        let low = GetCompressedFileSizeW(&HSTRING::from(file), Some(&raw mut high));
        (low, GetLastError())
    };
    if low == INVALID_FILE_SIZE && error != NO_ERROR {
        return Err(std::io::Error::from_raw_os_error(error.0.cast_signed()));
    }
    Ok(u64::from(high) << 32 | u64::from(low))
}

/// The name of the file system that a folder is on.
fn file_system(folder: &Path) -> windows::core::Result<String> {
    let (mut volume, mut name) = ([0; 1024], [0; 64]);
    // SAFETY: a text that ends with a zero, and a place for the answer, which ends with one too.
    unsafe { GetVolumePathNameW(&HSTRING::from(folder), &mut volume)? };
    // SAFETY: as above.
    unsafe { GetVolumeInformationW(PCWSTR(volume.as_ptr()), None, None, None, None, Some(&mut name))? };
    Ok(String::from_utf16_lossy(&name).trim_end_matches('\0').to_owned())
}

/// NTFS does in folders that are marked so, which new files in them get.
pub fn compresses(folder: &Path) -> bool {
    let is_marked = folder
        .metadata()
        .map_or(true, |about| about.file_attributes() & FILE_ATTRIBUTE_COMPRESSED.0 != 0);
    is_marked || !file_system(folder).is_ok_and(|name| name == "NTFS")
}

type Does = Box<dyn Fn(bool) + Send + Sync>;
static BEFORE_SHUTDOWN: OnceLock<Does> = OnceLock::new();

extern "system" fn hear(window: HWND, message: u32, first: WPARAM, second: LPARAM) -> LRESULT {
    let does = BEFORE_SHUTDOWN.get();
    match message {
        WM_QUERYENDSESSION => {
            // SAFETY: the window is of this thread. It is what people read if this takes longer than five seconds.
            let _ = unsafe { ShutdownBlockReasonCreate(window, w!("Stopping the sandboxes of Loft")) };
            does.inspect(|does| does(true));
            // SAFETY: as above.
            let _ = unsafe { ShutdownBlockReasonDestroy(window) };
            LRESULT(1)
        }
        WM_ENDSESSION => {
            // Somebody else did not let Windows end.
            if first.0 == 0 {
                does.inspect(|does| does(false));
            }
            LRESULT(0)
        }
        // SAFETY: passes on what Windows gave.
        _ => unsafe { DefWindowProcW(window, message, first, second) },
    }
}

/// Calls this with `true` before Windows ends the session of this user, and waits for it; with `false` if it then does not.
/// Windows tells that to windows alone, so there is one that nobody sees.
pub fn before_shutdown(_home: &Path, does: impl Fn(bool) + Send + Sync + 'static) -> Result<()> {
    if BEFORE_SHUTDOWN.set(Box::new(does)).is_err() {
        return Ok(());
    }
    std::thread::Builder::new().spawn(|| {
        let class = WNDCLASSW {
            lpfnWndProc: Some(hear),
            lpszClassName: w!("LoftMicrosandbox"),
            ..WNDCLASSW::default()
        };
        // SAFETY: the class and its name are there for as long as this program, and its function takes all messages.
        let window = unsafe {
            RegisterClassW(&raw const class);
            let (style, title) = (WINDOW_EX_STYLE::default(), w!("Loft Microsandbox"));
            CreateWindowExW(
                style,
                class.lpszClassName,
                title,
                WS_OVERLAPPED,
                0,
                0,
                0,
                0,
                None,
                None,
                None,
                None,
            )
        };
        if let Err(error) = window {
            eprintln!("Windows can't tell when it ends: {error}");
            return;
        }
        let mut message = MSG::default();
        // SAFETY: a place for each message, which goes to the window above.
        while unsafe { GetMessageW(&raw mut message, None, 0, 0) }.0 > 0 {
            // SAFETY: as above.
            unsafe { DispatchMessageW(&raw const message) };
        }
    })?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_whether_a_folder_is_compressed() {
        let folder = tempfile::tempdir().unwrap();
        assert!(!compresses(folder.path()));
        done(tool("compact.exe").arg("/c").arg(folder.path())).unwrap();
        assert!(compresses(folder.path()));
        assert!(compresses(Path::new("Z:\\none\\such")));
    }
}
