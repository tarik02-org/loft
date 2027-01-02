//! Packs a folder of an environment for its archive, and unpacks one into it, for Loft.
//!
//! It speaks over its pipes in frames: a byte that says what it is, a length of four bytes, and so many bytes. A part is
//! only sent once the other side has asked for `MORE`, as nothing else holds back who is faster. What becomes of it is a
//! frame too, after which the program stays until its input is closed: Loft may miss what one prints that ends.

use std::collections::VecDeque;
use std::ffi::OsStr;
use std::io::{BufReader, ErrorKind, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::mpsc::{Receiver, SyncSender, sync_channel};
use std::sync::{Arc, Mutex, PoisonError};
use std::thread::{JoinHandle, available_parallelism, scope, spawn};

use clap::Subcommand;
use flate2::Compression;
use flate2::bufread::MultiGzDecoder;
use flate2::write::GzEncoder;
use loft_resident::problem::{Problem, Result};

const MORE: u8 = 0;
const PART: u8 = 1;
const END: u8 = 2;
const FAILED: u8 = 3;

/// Each is a blob in the storage of Loft, which reads no larger one.
const PART_SIZE: usize = 8 * 1024 * 1024;
/// Packed by itself, so that several are packed at once. A file of several `gzip` members is one of `gzip` too.
const BLOCK_SIZE: usize = 1024 * 1024;
/// Each has a few blocks in memory, and a sandbox has other work.
const MOST_WORKERS: usize = 4;
/// On their way while another one is unpacked.
const PARTS_AHEAD: usize = 2;
/// A `tar` ends with two blocks of zeros.
const ZEROS_AT_END: usize = 1024;
const LONGEST_COMPLAINT: u64 = 4000;

#[derive(Subcommand)]
pub enum What {
    /// Pack a folder, and hand out the parts
    Pack { folder: PathBuf },
    /// Unpack the parts that come over what is in a folder
    Unpack { folder: PathBuf },
}

pub fn done_as_asked(what: What) -> Result<()> {
    let (mut from, mut to) = (std::io::stdin().lock(), std::io::stdout().lock());
    let tar = OsStr::new("tar");
    let done = match what {
        What::Pack { folder } => pack(tar, &folder, &mut from, &mut to),
        What::Unpack { folder } => unpack(tar, &folder, &mut from, &mut to),
    };
    match &done {
        Ok(()) => send(&mut to, END, &[])?,
        Err(problem) => send(&mut to, FAILED, problem.to_string().as_bytes())?,
    }
    std::io::copy(&mut from, &mut std::io::sink())?;
    Ok(())
}

fn send(to: &mut impl Write, kind: u8, bytes: &[u8]) -> Result<()> {
    let length = u32::try_from(bytes.len()).map_err(|error| Problem::said(error.to_string()))?;
    to.write_all(&[kind])?;
    to.write_all(&length.to_be_bytes())?;
    to.write_all(bytes)?;
    Ok(to.flush()?)
}

fn receive(from: &mut impl Read) -> std::io::Result<(u8, Vec<u8>)> {
    let mut head = [0; 5];
    from.read_exact(&mut head)?;
    let [kind, length @ ..] = head;
    let length = u32::from_be_bytes(length) as usize;
    if length > PART_SIZE {
        return Err(std::io::Error::new(
            ErrorKind::InvalidData,
            "Loft sent a part that is too large",
        ));
    }
    let mut bytes = vec![0; length];
    from.read_exact(&mut bytes)?;
    Ok((kind, bytes))
}

/// The `tar` of the environment: it knows of hard links, owners and whatever else its files have.
struct Tar {
    child: Child,
    complaint: Option<JoinHandle<String>>,
}

impl Tar {
    fn start(line: &mut Command) -> Result<Self> {
        let mut child = line
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|error| Problem::said(format!("Couldn't start tar: {error}")))?;
        let complaint = child.stderr.take().map(|mut from| {
            spawn(move || {
                let mut said = Vec::new();
                let _ = from.by_ref().take(LONGEST_COMPLAINT).read_to_end(&mut said);
                // It would wait for somebody to read the rest.
                let _ = std::io::copy(&mut from, &mut std::io::sink());
                String::from_utf8_lossy(&said).trim().to_owned()
            })
        });
        Ok(Self { child, complaint })
    }

    /// Fails unless it ended well, or with a code that is none of an error.
    fn end(mut self, is_fine: impl FnOnce(i32) -> bool) -> Result<()> {
        let status = self.child.wait()?;
        let complaint = self.complaint.take().and_then(|said| said.join().ok());
        if status.success() || status.code().is_some_and(is_fine) {
            return Ok(());
        }
        Err(match complaint {
            Some(said) if !said.is_empty() => Problem::said(said),
            _ => Problem::said(format!("tar ended with {status}")),
        })
    }
}

impl Drop for Tar {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// Others, such as those of BSD and BusyBox, take other options, and end with 1 for every error.
fn is_gnu(tar: &OsStr) -> bool {
    Command::new(tar)
        .arg("--version")
        .stdin(Stdio::null())
        .output()
        .is_ok_and(|said| String::from_utf8_lossy(&said.stdout).contains("GNU"))
}

/// How many zeros there are at the end of what came so far.
#[derive(Default)]
struct Ending(usize);

impl Ending {
    fn take(&mut self, bytes: &[u8]) {
        let zeros = bytes.iter().rev().take_while(|one| **one == 0).count();
        self.0 = if zeros == bytes.len() { self.0 + zeros } else { zeros };
    }

    /// A `tar` that was cut off between two files looks whole otherwise, also to another `tar`.
    fn check(&self) -> Result<()> {
        if self.0 < ZEROS_AT_END {
            return Err(Problem::said("The archive ends too early"));
        }
        Ok(())
    }
}

type Packed = std::io::Result<Vec<u8>>;

fn pack(tar: &OsStr, folder: &Path, asks: &mut impl Read, to: &mut impl Write) -> Result<()> {
    let workers = available_parallelism().map_or(1, usize::from).min(MOST_WORKERS);
    let mut packing = Tar::start(
        Command::new(tar)
            .args(["-cf", "-", "-C"])
            .arg(folder)
            .arg(".")
            .stdin(Stdio::null())
            .stdout(Stdio::piped()),
    )?;
    let Some(content) = packing.child.stdout.take() else {
        return Err(Problem::said("tar has no output"));
    };
    scope(|threads| {
        let (to_pack, blocks) = sync_channel::<(Vec<u8>, SyncSender<Packed>)>(workers);
        // In the order of the blocks, whichever is done first.
        let (in_order, packed) = sync_channel::<Receiver<Packed>>(workers);
        let blocks = Arc::new(Mutex::new(blocks));
        for _ in 0..workers {
            let blocks = blocks.clone();
            threads.spawn(move || {
                loop {
                    let next = blocks.lock().unwrap_or_else(PoisonError::into_inner).recv();
                    let Ok((block, done)) = next else { return };
                    let _ = done.send(compressed(&block));
                }
            });
        }
        drop(blocks);
        let reading = threads.spawn(move || read_blocks(content, &to_pack, &in_order));

        let mut part = Vec::with_capacity(PART_SIZE + BLOCK_SIZE);
        for block in packed {
            let block = block
                .recv()
                .map_err(|_| Problem::said("A part of the archive was not packed"))??;
            part.extend(block);
            while part.len() >= PART_SIZE {
                let rest = part.split_off(PART_SIZE);
                hand_out(&part, asks, to)?;
                part = rest;
            }
        }
        let ending = reading
            .join()
            .map_err(|_| Problem::said("What tar packed couldn't be read"))??;
        // GNU's ends with 1 if something changed while it read, which is no reason to keep nothing.
        packing.end(|code| code == 1 && is_gnu(tar))?;
        ending.check()?;
        if !part.is_empty() {
            hand_out(&part, asks, to)?;
        }
        // Only who asks is told that there is no more.
        asked(asks)
    })
}

fn compressed(block: &[u8]) -> Packed {
    let mut packed = GzEncoder::new(Vec::with_capacity(BLOCK_SIZE / 2), Compression::default());
    packed.write_all(block)?;
    packed.finish()
}

/// Until the last one, or until nobody takes them any more.
fn read_blocks(
    mut content: ChildStdout,
    to_pack: &SyncSender<(Vec<u8>, SyncSender<Packed>)>,
    in_order: &SyncSender<Receiver<Packed>>,
) -> std::io::Result<Ending> {
    let mut ending = Ending::default();
    loop {
        let mut block = Vec::with_capacity(BLOCK_SIZE);
        if content.by_ref().take(BLOCK_SIZE as u64).read_to_end(&mut block)? == 0 {
            return Ok(ending);
        }
        ending.take(&block);
        let (done, packed) = sync_channel(1);
        if to_pack.send((block, done)).is_err() || in_order.send(packed).is_err() {
            return Ok(ending);
        }
    }
}

fn asked(asks: &mut impl Read) -> Result<()> {
    match receive(asks)? {
        (MORE, _) => Ok(()),
        _ => Err(Problem::said("Loft asked for something unknown")),
    }
}

fn hand_out(part: &[u8], asks: &mut impl Read, to: &mut impl Write) -> Result<()> {
    asked(asks)?;
    send(to, PART, part)
}

/// What is in the parts as one stream, which asks for the next ones by itself.
struct Parts<'a, From, To> {
    from: &'a mut From,
    to: &'a mut To,
    now: VecDeque<u8>,
    is_over: bool,
}

impl<From: Read, To: Write> Read for Parts<'_, From, To> {
    fn read(&mut self, into: &mut [u8]) -> std::io::Result<usize> {
        while self.now.is_empty() && !self.is_over {
            match receive(self.from)? {
                (PART, bytes) => {
                    self.now = bytes.into();
                    send(self.to, MORE, &[]).map_err(std::io::Error::other)?;
                }
                (END, _) => self.is_over = true,
                _ => return Err(std::io::Error::other("Loft sent something unknown")),
            }
        }
        self.now.read(into)
    }
}

fn unpack(tar: &OsStr, folder: &Path, from: &mut impl Read, to: &mut impl Write) -> Result<()> {
    std::fs::create_dir_all(folder).map_err(|error| Problem::at(folder, error))?;
    // Without `P`, GNU's puts off links with `..`, and then compares the inode of each folder before it gives it its mode
    // and owner. OverlayFS changes these numbers, so large archives failed. Without `p`, it takes some modes away.
    let options = if is_gnu(tar) { "-xpPf" } else { "-xf" };
    let mut unpacking = Tar::start(
        Command::new(tar)
            .args([options, "-", "-C"])
            .arg(folder)
            .stdin(Stdio::piped())
            .stdout(Stdio::null()),
    )?;
    let Some(content) = unpacking.child.stdin.take() else {
        return Err(Problem::said("tar has no input"));
    };
    for _ in 0..PARTS_AHEAD {
        send(to, MORE, &[])?;
    }
    let parts = Parts {
        from,
        to,
        now: VecDeque::new(),
        is_over: false,
    };
    let ending = hand_on(
        MultiGzDecoder::new(BufReader::with_capacity(BLOCK_SIZE, parts)),
        content,
    )?;
    unpacking.end(|_| false)?;
    ending.check()
}

fn hand_on(mut content: impl Read, to: ChildStdin) -> Result<Ending> {
    let mut to = Some(to);
    let mut ending = Ending::default();
    let mut block = vec![0; BLOCK_SIZE];
    loop {
        let size = content.read(&mut block).map_err(|error| match error.kind() {
            ErrorKind::UnexpectedEof => Problem::said("The archive ends too early"),
            _ => error.into(),
        })?;
        if size == 0 {
            return Ok(ending);
        }
        ending.take(&block[..size]);
        // One that failed says why as it ends, and one that is done may not wait for the last zeros.
        if let Some(Err(error)) = to.as_mut().map(|to| to.write_all(&block[..size])) {
            if error.kind() != ErrorKind::BrokenPipe {
                return Err(error.into());
            }
            to = None;
        }
    }
}

#[cfg(test)]
#[cfg(unix)]
mod tests {
    use std::fs::{Permissions, create_dir, read, read_to_string, set_permissions, write};
    use std::os::unix::fs::{MetadataExt, PermissionsExt};

    use super::*;

    const TAR: &str = "tar";

    fn frames(mut from: &[u8]) -> Vec<(u8, Vec<u8>)> {
        let mut all = Vec::new();
        while !from.is_empty() {
            all.push(receive(&mut from).unwrap());
        }
        all
    }

    fn sent(all: &[(u8, &[u8])]) -> Vec<u8> {
        let mut to = Vec::new();
        for (kind, bytes) in all {
            send(&mut to, *kind, bytes).unwrap();
        }
        to
    }

    fn packed_by(tar: &str, folder: &Path) -> Result<Vec<Vec<u8>>> {
        let mut out = Vec::new();
        let asks = sent(&[(MORE, [].as_slice()); 20]);
        pack(OsStr::new(tar), folder, &mut asks.as_slice(), &mut out)?;
        Ok(frames(&out)
            .into_iter()
            .map(|(kind, bytes)| {
                assert_eq!(kind, PART);
                bytes
            })
            .collect())
    }

    fn unpacked(parts: &[Vec<u8>], folder: &Path) -> Result<()> {
        let mut all: Vec<(u8, &[u8])> = parts.iter().map(|one| (PART, one.as_slice())).collect();
        all.push((END, &[]));
        unpack(OsStr::new(TAR), folder, &mut sent(&all).as_slice(), &mut Vec::new())
    }

    /// Bytes that don't get smaller.
    fn noise(size: usize) -> Vec<u8> {
        let mut state = 7_u32;
        (0..size)
            .map(|_| {
                state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                state.to_be_bytes()[0]
            })
            .collect()
    }

    fn script(folder: &Path, text: &str) -> String {
        let path = folder.join("other-tar");
        write(&path, format!("#!/bin/sh\n{text}\n")).unwrap();
        set_permissions(&path, Permissions::from_mode(0o755)).unwrap();
        path.to_string_lossy().into_owned()
    }

    #[test]
    fn has_a_folder_back_from_its_parts() {
        let place = tempfile::tempdir().unwrap();
        let (from, to) = (place.path().join("from"), place.path().join("to/deep"));
        create_dir(&from).unwrap();
        let large = noise(PART_SIZE * 2 + 5);
        write(from.join("large"), &large).unwrap();
        write(from.join("-odd name"), "odd").unwrap();
        std::fs::hard_link(from.join("-odd name"), from.join("the same")).unwrap();
        std::os::unix::fs::symlink("../from/large", from.join("link")).unwrap();
        create_dir(from.join("shared")).unwrap();
        set_permissions(from.join("shared"), Permissions::from_mode(0o3775)).unwrap();

        let parts = packed_by(TAR, &from).unwrap();
        let sizes: Vec<usize> = parts.iter().map(Vec::len).collect();
        assert_eq!(sizes[..2], [PART_SIZE, PART_SIZE]);
        assert_eq!(sizes.len(), 3);
        unpacked(&parts, &to).unwrap();
        assert!(read(to.join("large")).unwrap() == large);
        assert_eq!(std::fs::read_link(to.join("link")).unwrap(), Path::new("../from/large"));
        let of = |name: &str| std::fs::metadata(to.join(name)).unwrap();
        assert_eq!(of("-odd name").ino(), of("the same").ino());
        assert_eq!(of("shared").mode() & 0o7777, 0o3775);
    }

    #[test]
    fn unpacks_what_gzip_has_packed_as_one() {
        let place = tempfile::tempdir().unwrap();
        let (from, to) = (place.path().join("from"), place.path().join("to"));
        create_dir(&from).unwrap();
        write(from.join("file"), noise(300_000)).unwrap();
        let archive = Command::new(TAR).args(["-czf", "-", "-C"]).arg(&from).arg(".").output();
        let parts: Vec<Vec<u8>> = archive.unwrap().stdout.chunks(70_000).map(Vec::from).collect();
        unpacked(&parts, &to).unwrap();
        assert!(read(to.join("file")).unwrap() == noise(300_000));
    }

    #[test]
    fn hands_out_nothing_that_nobody_asked_for() {
        let place = tempfile::tempdir().unwrap();
        write(place.path().join("large"), noise(PART_SIZE * 2)).unwrap();
        let mut out = Vec::new();
        let asks = sent(&[(MORE, &[])]);
        assert!(pack(OsStr::new(TAR), place.path(), &mut asks.as_slice(), &mut out).is_err());
        assert_eq!(frames(&out).len(), 1);
    }

    #[test]
    fn has_no_archive_that_is_not_whole_whatever_tar_says() {
        let place = tempfile::tempdir().unwrap();
        let folder = place.path().join("from");
        create_dir(&folder).unwrap();
        write(folder.join("file"), "precious").unwrap();
        let of = |version: &str, packing: &str| {
            let tar = script(
                place.path(),
                &format!("[ \"$1\" = --version ] && echo '{version}' && exit\n{packing}"),
            );
            packed_by(&tar, &folder).map(|parts| parts.len())
        };
        let gnu = "tar (GNU tar) 1.35";
        assert_eq!(of(gnu, "tar \"$@\"; exit 1"), Ok(1));
        assert_eq!(of("bsdtar 3.5.3", "tar \"$@\""), Ok(1));
        for (version, packing, says) in [
            ("bsdtar 3.5.3", "tar \"$@\"; exit 1", "exit status: 1"),
            (gnu, "tar \"$@\"; echo no room >&2; exit 2", "no room"),
            (gnu, "tar \"$@\"; kill -9 $$", "signal"),
            (gnu, "tar \"$@\" | head -c 1536", "too early"),
            (gnu, ":", "too early"),
        ] {
            let words = of(version, packing).unwrap_err().to_string();
            assert!(words.contains(says), "{packing}: {words}");
        }
    }

    #[test]
    fn says_so_if_an_archive_ends_too_early() {
        let place = tempfile::tempdir().unwrap();
        let from = place.path().join("from");
        create_dir(&from).unwrap();
        write(from.join("a"), noise(PART_SIZE + 10)).unwrap();
        write(from.join("b"), "last").unwrap();
        let whole = packed_by(TAR, &from).unwrap();
        // Between two files, where `tar` itself finds nothing wrong.
        let between = Command::new("sh")
            .args(["-c", "tar -cf - -C \"$1\" b | head -c 1024 | gzip", "sh"])
            .arg(&from)
            .output();
        for (parts, name) in [
            (vec![], "nothing"),
            (whole[..1].to_vec(), "the first part"),
            (vec![between.unwrap().stdout], "a file"),
        ] {
            let failed = unpacked(&parts, &place.path().join("to")).unwrap_err().to_string();
            assert!(failed.contains("too early"), "{name}: {failed}");
        }
        let swapped: Vec<Vec<u8>> = whole.iter().rev().cloned().collect();
        assert!(unpacked(&swapped, &place.path().join("to")).is_err());

        // Loft went away.
        let cut = sent(&[(PART, whole[0].as_slice())]);
        let gone = unpack(
            OsStr::new(TAR),
            &place.path().join("to"),
            &mut cut.as_slice(),
            &mut Vec::new(),
        );
        assert!(gone.is_err());
    }

    #[test]
    fn says_what_tar_said_as_it_could_not_unpack() {
        let place = tempfile::tempdir().unwrap();
        let from = place.path().join("from");
        create_dir(&from).unwrap();
        write(from.join("large"), noise(3_000_000)).unwrap();
        let parts = packed_by(TAR, &from).unwrap();
        let tar = script(place.path(), "echo 'No space left on device' >&2; exit 2");
        let all = sent(&[(PART, parts[0].as_slice()), (END, &[])]);
        let to = place.path().join("to");
        let failed = unpack(OsStr::new(&tar), &to, &mut all.as_slice(), &mut Vec::new()).unwrap_err();
        assert_eq!(failed.to_string(), "No space left on device");
        assert!(read_to_string(to.join("large")).is_err());
    }
}
