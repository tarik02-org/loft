//! What Windows has no safe way to be asked.
#![allow(unsafe_code, reason = "Windows has no other way to be asked this")]

use std::ffi::c_void;
use std::fs::File;
use std::io;
use std::mem::size_of;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::os::windows::fs::OpenOptionsExt;
use std::os::windows::io::{AsRawHandle, IntoRawHandle};
use std::path::Path;
use std::slice;

use tokio::net::windows::named_pipe::{NamedPipeClient, NamedPipeServer, ServerOptions};
use windows::Win32::Foundation::{ERROR_SUCCESS, HANDLE, HLOCAL, LocalFree};
use windows::Win32::NetworkManagement::IpHelper::{
    GetExtendedTcpTable, MIB_TCP6ROW_OWNER_PID, MIB_TCP6TABLE_OWNER_PID, MIB_TCPROW_OWNER_PID, MIB_TCPTABLE_OWNER_PID,
    TCP_TABLE_OWNER_PID_LISTENER,
};
use windows::Win32::Networking::WinSock::{ADDRESS_FAMILY, AF_INET, AF_INET6};
use windows::Win32::Security::Authorization::{
    ConvertSecurityDescriptorToStringSecurityDescriptorW, ConvertStringSecurityDescriptorToSecurityDescriptorW,
    GetSecurityInfo, SDDL_REVISION_1, SE_FILE_OBJECT,
};
use windows::Win32::Security::{
    DACL_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR, SECURITY_ATTRIBUTES, SetKernelObjectSecurity,
};
use windows::Win32::Storage::FileSystem::{
    FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OVERLAPPED, READ_CONTROL, SECURITY_IDENTIFICATION, WRITE_DAC,
};
use windows::Win32::System::Console::{STD_ERROR_HANDLE, SetStdHandle};
use windows::Win32::System::JobObjects::{
    JOBOBJECT_BASIC_PROCESS_ID_LIST, JobObjectBasicProcessIdList, QueryInformationJobObject,
};
use windows::core::{HSTRING, PWSTR};

/// To read and write a pipe, and not to make another one of its name: with that, what is in the sandbox could take the
/// place of who made it.
const READ_AND_WRITE: u32 = 0x0012_019b;

/// A pipe that whoever makes it may use, and the user of the sandbox if they are named, and nobody else. The first one of
/// a name is made as such, so that no other program can have it already.
pub fn pipe(name: &str, is_first: bool, who: Option<&str>) -> io::Result<NamedPipeServer> {
    let theirs = who.map(|who| format!("(A;;{READ_AND_WRITE:#x};;;{who})"));
    let rights = HSTRING::from(format!("D:P(A;;GA;;;OW){}", theirs.unwrap_or_default()));
    let mut descriptor = PSECURITY_DESCRIPTOR::default();
    // SAFETY: a text that ends with a zero, and a place for the answer, which is given back below.
    unsafe {
        ConvertStringSecurityDescriptorToSecurityDescriptorW(&rights, SDDL_REVISION_1, &raw mut descriptor, None)
    }?;
    let mut attributes = SECURITY_ATTRIBUTES {
        nLength: u32::try_from(size_of::<SECURITY_ATTRIBUTES>()).unwrap_or(0),
        lpSecurityDescriptor: descriptor.0,
        bInheritHandle: false.into(),
    };
    // SAFETY: the attributes and what they point to are there until the pipe is made, which has a copy of them then.
    let made = unsafe {
        ServerOptions::new()
            .first_pipe_instance(is_first)
            .create_with_security_attributes_raw(name, (&raw mut attributes).cast())
    };
    // SAFETY: Windows made it above for whoever asked, and nobody has it any more.
    unsafe { LocalFree(Some(HLOCAL(descriptor.0))) };
    made
}

/// Calls at a pipe that was made outside, from in the sandbox. Tokio's own way asks for the right to make one too.
pub fn call(name: &str) -> io::Result<NamedPipeClient> {
    let pipe = File::options()
        .access_mode(READ_AND_WRITE)
        .custom_flags(FILE_FLAG_OVERLAPPED.0)
        // Who made it hears who this is, and cannot act as them.
        .security_qos_flags(SECURITY_IDENTIFICATION.0)
        .open(name)?;
    // SAFETY: it is a pipe that was opened just now, as Tokio needs it, and nobody else has it.
    unsafe { NamedPipeClient::from_raw_handle(pipe.into_raw_handle()) }
}

/// Has all that this process says of problems go to a file from now on. It is opened here, and not by `cmd`: what that opens
/// nobody can delete, and it is handed on to each program that lives longer than this one, so that the next one could not
/// write there.
pub fn say_into(log: &Path) -> io::Result<()> {
    let log = File::create(log)?;
    // SAFETY: the file is open, and stays open for as long as this process is there.
    unsafe { SetStdHandle(STD_ERROR_HANDLE, HANDLE(log.into_raw_handle())) }?;
    Ok(())
}

/// Has a user see of a folder that it is there. Windows would walk through all that is in the folder for a change of its
/// rights, but not if it is written on the folder alone: nothing of this is handed down. It is written once for each who
/// asks, as another sandbox may need it for longer.
pub fn show(folder: &Path, who: &str) -> io::Result<()> {
    let entry = seeing(who);
    change_rights(folder, |rights| {
        // Behind those that refuse something, as Windows goes by the first that fits.
        let mut at = rights.find('(').unwrap_or(rights.len());
        while rights[at..].starts_with("(D;") {
            at += rights[at..].find(')')? + 1;
        }
        Some(format!("{}{entry}{}", &rights[..at], &rights[at..]))
    })
}

/// Takes that back, once.
pub fn hide(folder: &Path, who: &str) -> io::Result<()> {
    let entry = seeing(who);
    change_rights(folder, |rights| {
        rights.contains(&entry).then(|| rights.replacen(&entry, "", 1))
    })
}

/// To read what kind of thing it is and to wait for it, as Windows writes that itself.
fn seeing(who: &str) -> String {
    format!("(A;;0x100080;;;{who})")
}

fn to_change_rights(path: &Path) -> io::Result<File> {
    File::options()
        .access_mode(READ_CONTROL.0 | WRITE_DAC.0)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS.0)
        .open(path)
}

/// Fails if this user may not. Nothing is changed.
pub fn may_change_rights(path: &Path) -> io::Result<()> {
    to_change_rights(path).map(drop)
}

/// The rights as a text, and that in their place which is made of it, if anything is.
fn change_rights(folder: &Path, change: impl FnOnce(&str) -> Option<String>) -> io::Result<()> {
    let open = to_change_rights(folder)?;
    let handle = HANDLE(open.as_raw_handle());
    let mut descriptor = PSECURITY_DESCRIPTOR::default();
    // SAFETY: the folder is open for this, and the place for the answer is given back below.
    let said = unsafe {
        GetSecurityInfo(
            handle,
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION,
            None,
            None,
            None,
            None,
            Some(&raw mut descriptor),
        )
    };
    said.ok()?;
    let mut text = PWSTR::null();
    // SAFETY: Windows has just made what it reads here. The text ends with a zero, and is given back once it is copied.
    let rights = unsafe {
        let made = ConvertSecurityDescriptorToStringSecurityDescriptorW(
            descriptor,
            SDDL_REVISION_1,
            DACL_SECURITY_INFORMATION,
            &raw mut text,
            None,
        );
        LocalFree(Some(HLOCAL(descriptor.0)));
        made?;
        let rights = text.to_string();
        LocalFree(Some(HLOCAL(text.0.cast())));
        rights.map_err(io::Error::other)?
    };
    let Some(changed) = change(&rights) else {
        return Ok(());
    };
    // It stays marked as one that takes over what is handed down to it only if that is asked for.
    let changed = HSTRING::from(changed.replacen("D:AI", "D:ARAI", 1));
    let mut descriptor = PSECURITY_DESCRIPTOR::default();
    // SAFETY: a text that ends with a zero, and a place for the answer, which is given back once it is written.
    unsafe {
        ConvertStringSecurityDescriptorToSecurityDescriptorW(&changed, SDDL_REVISION_1, &raw mut descriptor, None)?;
        let written = SetKernelObjectSecurity(handle, DACL_SECURITY_INFORMATION, descriptor);
        LocalFree(Some(HLOCAL(descriptor.0)));
        written?;
    }
    Ok(())
}

/// Who listens on a port, and at which address.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Listening {
    pub at: IpAddr,
    pub process: u32,
}

/// All that listen on a port of this computer.
pub fn listening(port: u16) -> io::Result<Vec<Listening>> {
    let (four, six) = (table(AF_INET)?, table(AF_INET6)?);
    // The port is in the first two bytes, the higher one first.
    let is_it = |of: u32| {
        let [high, low, ..] = of.to_ne_bytes();
        u16::from_be_bytes([high, low]) == port
    };
    let table = four.as_ptr().cast::<MIB_TCPTABLE_OWNER_PID>();
    // SAFETY: Windows has written such a table there, with as many rows as it says. All of it is made of plain numbers.
    let four = unsafe { slice::from_raw_parts((&raw const (*table).table).cast(), (*table).dwNumEntries as usize) };
    let four = four.iter().filter(|row: &&MIB_TCPROW_OWNER_PID| is_it(row.dwLocalPort));
    let table = six.as_ptr().cast::<MIB_TCP6TABLE_OWNER_PID>();
    // SAFETY: as above.
    let six = unsafe { slice::from_raw_parts((&raw const (*table).table).cast(), (*table).dwNumEntries as usize) };
    let six = six.iter().filter(|row: &&MIB_TCP6ROW_OWNER_PID| is_it(row.dwLocalPort));
    let four = four.map(|row| Listening {
        at: Ipv4Addr::from(row.dwLocalAddr.to_ne_bytes()).into(),
        process: row.dwOwningPid,
    });
    let six = six.map(|row| Listening {
        at: Ipv6Addr::from(row.ucLocalAddr).into(),
        process: row.dwOwningPid,
    });
    Ok(four.chain(six).collect())
}

fn table(family: ADDRESS_FAMILY) -> io::Result<Vec<u32>> {
    let ask = |place: Option<*mut c_void>, size: &mut u32| {
        // SAFETY: the place, if there is one, is as large as is said.
        unsafe { GetExtendedTcpTable(place, size, false, u32::from(family.0), TCP_TABLE_OWNER_PID_LISTENER, 0) }
    };
    let mut size = 0;
    ask(None, &mut size);
    // Somebody may begin to listen meanwhile.
    let mut place = vec![0_u32; size as usize / size_of::<u32>() + 1024];
    size = u32::try_from(place.len() * size_of::<u32>()).unwrap_or(u32::MAX);
    match ask(Some(place.as_mut_ptr().cast()), &mut size) {
        said if said == ERROR_SUCCESS.0 => Ok(place),
        said => Err(io::Error::from_raw_os_error(said.cast_signed())),
    }
}

/// Whether a program is in the same sandbox as this one, which has to be in one.
pub fn is_in_here(process: u32) -> io::Result<bool> {
    let mut place = vec![0_usize; 4096];
    let size = u32::try_from(place.len() * size_of::<usize>()).unwrap_or(u32::MAX);
    // SAFETY: the place is as large as is said, and aligned for the list.
    unsafe { QueryInformationJobObject(None, JobObjectBasicProcessIdList, place.as_mut_ptr().cast(), size, None) }?;
    let list = place.as_ptr().cast::<JOBOBJECT_BASIC_PROCESS_ID_LIST>();
    // SAFETY: Windows has written a list there, with as many numbers as it says.
    let all: &[usize] = unsafe {
        slice::from_raw_parts(
            (&raw const (*list).ProcessIdList).cast(),
            (*list).NumberOfProcessIdsInList as usize,
        )
    };
    Ok(all.contains(&(process as usize)))
}
