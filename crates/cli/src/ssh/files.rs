//! Files over SFTP, as `scp`, `sftp` and editors ask for them. It reaches what the user of the environment does.

use std::collections::HashMap;
use std::io::{ErrorKind, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::{Duration, UNIX_EPOCH};

use russh_sftp::protocol::{
    Attrs, Data, File as Named, FileAttributes, Handle, Name, OpenFlags, Packet, SftpHandle, SftpString, Status,
    StatusCode, Version,
};
use russh_sftp::server::{Handler, StatusReply};
use tokio::fs::{self, File, ReadDir};
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};

#[derive(Default)]
pub struct Files {
    open: HashMap<Vec<u8>, Open>,
    last: u64,
}

enum Open {
    File(File),
    Folder(Box<ReadDir>),
}

/// More than this at once is not asked for by anybody.
const MOST: u32 = 256 * 1024;
const MANY: usize = 128;

type Answer<A> = Result<A, StatusReply>;

fn refused(error: std::io::Error) -> StatusReply {
    let code = match error.kind() {
        ErrorKind::NotFound => StatusCode::NoSuchFile,
        ErrorKind::PermissionDenied => StatusCode::PermissionDenied,
        ErrorKind::UnexpectedEof => StatusCode::Eof,
        _ => StatusCode::Failure,
    };
    code.with_message(error.to_string())
}

fn done(id: u32, result: std::io::Result<()>) -> Answer<Status> {
    result.map_err(refused)?;
    Ok(Status {
        id,
        status_code: StatusCode::Ok,
        error_message: "Ok".into(),
        language_tag: "en-US".into(),
    })
}

/// From the home folder, if it is not a full one.
fn path_of(text: &SftpString) -> PathBuf {
    #[cfg(unix)]
    let path = PathBuf::from(<std::ffi::OsString as std::os::unix::ffi::OsStringExt>::from_vec(
        text.as_bytes().to_vec(),
    ));
    // Clients write one of Windows as `/C:/Users/kim`.
    #[cfg(windows)]
    let path = {
        let text = text.to_string_lossy();
        let is_full = text.starts_with('/') && text.as_bytes().get(2) == Some(&b':');
        PathBuf::from(if is_full { &text[1..] } else { &text })
    };
    std::env::home_dir().unwrap_or_default().join(path)
}

fn text_of(path: &Path) -> SftpString {
    #[cfg(unix)]
    return std::os::unix::ffi::OsStrExt::as_bytes(path.as_os_str()).to_vec().into();
    #[cfg(windows)]
    format!("/{}", path.display().to_string().replace('\\', "/")).into()
}

fn times_in(attrs: &FileAttributes) -> Option<std::fs::FileTimes> {
    let at = |seconds: u32| UNIX_EPOCH + Duration::from_secs(seconds.into());
    let times = std::fs::FileTimes::new();
    Some(times.set_accessed(at(attrs.atime?)).set_modified(at(attrs.mtime?)))
}

async fn set(path: &Path, attrs: &FileAttributes) -> std::io::Result<()> {
    if let Some(size) = attrs.size {
        fs::OpenOptions::new()
            .write(true)
            .open(path)
            .await?
            .set_len(size)
            .await?;
    }
    #[cfg(unix)]
    if let Some(mode) = attrs.permissions {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, std::fs::Permissions::from_mode(mode & 0o7777)).await?;
    }
    if let Some(times) = times_in(attrs) {
        // One needs no right to write for that, and a folder cannot be opened to write.
        std::fs::File::open(path)?.set_times(times)?;
    }
    Ok(())
}

impl Files {
    fn keep(&mut self, id: u32, one: Open) -> Handle {
        self.last += 1;
        let handle = self.last.to_string();
        self.open.insert(handle.clone().into_bytes(), one);
        Handle {
            id,
            handle: handle.into(),
        }
    }

    fn file(&mut self, handle: &SftpHandle) -> Answer<&mut File> {
        match self.open.get_mut(handle.as_bytes()) {
            Some(Open::File(file)) => Ok(file),
            _ => Err(StatusCode::Failure.into()),
        }
    }
}

impl Handler for Files {
    type Error = StatusReply;

    fn unimplemented(&self) -> Self::Error {
        StatusCode::OpUnsupported.into()
    }

    async fn init(&mut self, _: u32, _: HashMap<String, String>) -> Answer<Version> {
        let mut version = Version::new();
        // By it a file takes the place of another one, which the plain way to rename does not do.
        version.extensions.insert(RENAME.into(), "1".into());
        Ok(version)
    }

    async fn open(&mut self, id: u32, name: SftpString, flags: OpenFlags, attrs: FileAttributes) -> Answer<Handle> {
        let options = fs::OpenOptions::from(std::fs::OpenOptions::from(flags));
        #[cfg(unix)]
        let options = {
            let mut options = options;
            if let Some(mode) = attrs.permissions {
                options.mode(mode & 0o7777);
            }
            options
        };
        #[cfg(windows)]
        let _ = attrs;
        let file = options.open(path_of(&name)).await.map_err(refused)?;
        Ok(self.keep(id, Open::File(file)))
    }

    async fn close(&mut self, id: u32, handle: SftpHandle) -> Answer<Status> {
        match self.open.remove(handle.as_bytes()) {
            Some(Open::File(mut file)) => done(id, file.flush().await),
            Some(Open::Folder(_)) => done(id, Ok(())),
            None => Err(StatusCode::Failure.into()),
        }
    }

    async fn read(&mut self, id: u32, handle: SftpHandle, offset: u64, len: u32) -> Answer<Data> {
        let file = self.file(&handle)?;
        file.seek(SeekFrom::Start(offset)).await.map_err(refused)?;
        let mut data = Vec::new();
        file.take(len.min(MOST).into())
            .read_to_end(&mut data)
            .await
            .map_err(refused)?;
        if data.is_empty() {
            return Err(StatusCode::Eof.into());
        }
        Ok(Data { id, data })
    }

    async fn write(&mut self, id: u32, handle: SftpHandle, offset: u64, data: Vec<u8>) -> Answer<Status> {
        let file = self.file(&handle)?;
        file.seek(SeekFrom::Start(offset)).await.map_err(refused)?;
        done(id, file.write_all(&data).await)
    }

    async fn lstat(&mut self, id: u32, path: SftpString) -> Answer<Attrs> {
        let found = fs::symlink_metadata(path_of(&path)).await.map_err(refused)?;
        Ok(Attrs {
            id,
            attrs: (&found).into(),
        })
    }

    async fn stat(&mut self, id: u32, path: SftpString) -> Answer<Attrs> {
        let found = fs::metadata(path_of(&path)).await.map_err(refused)?;
        Ok(Attrs {
            id,
            attrs: (&found).into(),
        })
    }

    async fn fstat(&mut self, id: u32, handle: SftpHandle) -> Answer<Attrs> {
        let file = self.file(&handle)?;
        // What was written may be on its way.
        file.flush().await.map_err(refused)?;
        let found = file.metadata().await.map_err(refused)?;
        Ok(Attrs {
            id,
            attrs: (&found).into(),
        })
    }

    async fn setstat(&mut self, id: u32, path: SftpString, attrs: FileAttributes) -> Answer<Status> {
        done(id, set(&path_of(&path), &attrs).await)
    }

    async fn fsetstat(&mut self, id: u32, handle: SftpHandle, attrs: FileAttributes) -> Answer<Status> {
        let file = self.file(&handle)?;
        file.flush().await.map_err(refused)?;
        if let Some(size) = attrs.size {
            file.set_len(size).await.map_err(refused)?;
        }
        #[cfg(unix)]
        if let Some(mode) = attrs.permissions {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::Permissions::from_mode(mode & 0o7777);
            file.set_permissions(mode).await.map_err(refused)?;
        }
        if let Some(times) = times_in(&attrs) {
            let file = file.try_clone().await.map_err(refused)?.into_std().await;
            file.set_times(times).map_err(refused)?;
        }
        done(id, Ok(()))
    }

    async fn opendir(&mut self, id: u32, path: SftpString) -> Answer<Handle> {
        let folder = fs::read_dir(path_of(&path)).await.map_err(refused)?;
        Ok(self.keep(id, Open::Folder(Box::new(folder))))
    }

    async fn readdir(&mut self, id: u32, handle: SftpHandle) -> Answer<Name> {
        let Some(Open::Folder(folder)) = self.open.get_mut(handle.as_bytes()) else {
            return Err(StatusCode::Failure.into());
        };
        let mut files = Vec::new();
        while files.len() < MANY {
            let Some(one) = folder.next_entry().await.map_err(refused)? else {
                break;
            };
            // It may be gone by now.
            let attrs = one
                .metadata()
                .await
                .map_or_else(|_| FileAttributes::default(), |found| (&found).into());
            #[cfg(unix)]
            let name: SftpString = std::os::unix::ffi::OsStrExt::as_bytes(one.file_name().as_os_str())
                .to_vec()
                .into();
            #[cfg(windows)]
            let name: SftpString = one.file_name().to_string_lossy().into_owned().into();
            let mut file = Named::new(name, attrs);
            // The library writes a link as a file in the line that `ls -l` shows.
            if file.attrs.is_symlink() {
                file.longname.replace_range(..1, "l");
            }
            files.push(file);
        }
        if files.is_empty() {
            return Err(StatusCode::Eof.into());
        }
        Ok(Name { id, files })
    }

    async fn remove(&mut self, id: u32, path: SftpString) -> Answer<Status> {
        done(id, fs::remove_file(path_of(&path)).await)
    }

    async fn mkdir(&mut self, id: u32, path: SftpString, attrs: FileAttributes) -> Answer<Status> {
        let path = path_of(&path);
        fs::create_dir(&path).await.map_err(refused)?;
        done(id, set(&path, &FileAttributes { size: None, ..attrs }).await)
    }

    async fn rmdir(&mut self, id: u32, path: SftpString) -> Answer<Status> {
        done(id, fs::remove_dir(path_of(&path)).await)
    }

    async fn realpath(&mut self, id: u32, path: SftpString) -> Answer<Name> {
        let path = path_of(&path);
        // Of what is not there yet, clients ask too.
        let real = loft_resident::files::real(&path).or_else(|_| std::path::absolute(&path));
        Ok(Name {
            id,
            files: vec![Named::dummy(text_of(&real.map_err(refused)?))],
        })
    }

    async fn rename(&mut self, id: u32, from: SftpString, to: SftpString) -> Answer<Status> {
        let to = path_of(&to);
        if fs::symlink_metadata(&to).await.is_ok() {
            return Err(StatusCode::Failure.with_message("A file or folder with this name already exists"));
        }
        done(id, fs::rename(path_of(&from), to).await)
    }

    async fn readlink(&mut self, id: u32, path: SftpString) -> Answer<Name> {
        let to = fs::read_link(path_of(&path)).await.map_err(refused)?;
        Ok(Name {
            id,
            files: vec![Named::dummy(text_of(&to))],
        })
    }

    /// OpenSSH sends the two the other way around than the protocol has them, and all others do as it does.
    async fn symlink(&mut self, id: u32, to: SftpString, at: SftpString) -> Answer<Status> {
        #[cfg(unix)]
        {
            use std::os::unix::ffi::OsStringExt;
            let to = std::ffi::OsString::from_vec(to.into_bytes());
            done(id, fs::symlink(to, path_of(&at)).await)
        }
        #[cfg(windows)]
        {
            let _ = (id, to, at);
            Err(StatusCode::OpUnsupported.into())
        }
    }

    async fn extended(&mut self, id: u32, request: String, data: Vec<u8>) -> Answer<Packet> {
        if request != RENAME {
            return Err(StatusCode::OpUnsupported.into());
        }
        let (from, rest) = text_in(&data).ok_or(StatusCode::BadMessage)?;
        let (to, _) = text_in(rest).ok_or(StatusCode::BadMessage)?;
        done(id, fs::rename(path_of(&from), path_of(&to)).await).map(Packet::Status)
    }
}

const RENAME: &str = "posix-rename@openssh.com";

/// The first text of a message, and what comes after it.
fn text_in(data: &[u8]) -> Option<(SftpString, &[u8])> {
    let (length, rest) = data.split_first_chunk::<4>()?;
    let (text, rest) = rest.split_at_checked(u32::from_be_bytes(*length) as usize)?;
    Some((text.to_vec().into(), rest))
}
