//! Speaks with Loft over the pipes of the program, in frames: a byte that says what it is, the number of the part that
//! it is about and a length, of four bytes each, and so many bytes.
//!
//! The first one that Loft sends is the key of the archive. Each after that asks for something, and has one answer, which
//! comes when it is done: a few are asked for at once, and nothing is sent that nobody asked for. Parts are encrypted
//! here in any case. They go straight to the storage and come from there if Loft has sent an address, and through these
//! pipes if it asks for that. The program stays until its input is closed, as Loft may miss what one prints that ends.

use std::collections::{BTreeMap, HashMap};
use std::ffi::OsStr;
use std::io::{Cursor, Read, Write};
use std::path::PathBuf;
use std::sync::mpsc::{Receiver, sync_channel};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::thread::spawn;

use bytes::Bytes;
use loft_resident::problem::{Problem, Result};
use serde::Deserialize;

use super::bucket::{Address, Bucket, Missed};
use super::sealing::{KEY_SIZE, SEAL_SIZE, Sealing, sha256};
use super::{PART_SIZE, What, pack, unpack};

/// The first one: the key, and how the names of the parts begin.
const KEY: u8 = 0;
/// Pack this part and keep it. Answered with `OFFER`, or with `END` if there is none.
const NEXT: u8 = 1;
/// How large a part is, and the SHA-256 of it and of what it is once encrypted.
const OFFER: u8 = 2;
/// Bring this part into the storage and read it back, or have it from there. Answered with `DONE` or `MISSED`.
const DIRECT: u8 = 3;
const DONE: u8 = 4;
const MISSED: u8 = 5;
/// Send this part, encrypted. Answered with `PART`.
const SEND: u8 = 6;
/// A part, encrypted. From Loft it is to be unpacked, and answered with `DONE`.
const PART: u8 = 7;
/// There is no such part, as all are there. From Loft it is answered with the same once all is unpacked.
const END: u8 = 8;
/// It can't go on, and why.
const FAILED: u8 = 9;

pub struct Frame {
    kind: u8,
    number: u32,
    bytes: Vec<u8>,
}

fn send(to: &mut impl Write, kind: u8, number: u32, bytes: &[u8]) -> Result<()> {
    let length = u32::try_from(bytes.len()).map_err(|error| Problem::said(error.to_string()))?;
    to.write_all(&[kind])?;
    to.write_all(&number.to_be_bytes())?;
    to.write_all(&length.to_be_bytes())?;
    to.write_all(bytes)?;
    Ok(to.flush()?)
}

/// Nothing once the input is closed.
fn receive(from: &mut impl Read) -> Result<Option<Frame>> {
    let mut kind = [0];
    if from.read(&mut kind)? == 0 {
        return Ok(None);
    }
    let mut number = [0; 4];
    from.read_exact(&mut number)?;
    let mut length = [0; 4];
    from.read_exact(&mut length)?;
    let length = u32::from_be_bytes(length) as usize;
    if length > PART_SIZE + SEAL_SIZE {
        return Err(Problem::said("Loft sent a part that is too large"));
    }
    let mut bytes = vec![0; length];
    from.read_exact(&mut bytes)?;
    Ok(Some(Frame {
        kind: kind[0],
        number: u32::from_be_bytes(number),
        bytes,
    }))
}

fn held<A>(lock: &Mutex<A>) -> MutexGuard<'_, A> {
    lock.lock().unwrap_or_else(PoisonError::into_inner)
}

fn unknown() -> Problem {
    Problem::said("Loft asked for something unknown")
}

/// What is said to a frame.
type Answer = (u8, Bytes);

fn silent(kind: u8) -> Answer {
    (kind, Bytes::new())
}

fn missed(why: Missed) -> Answer {
    (MISSED, why.told().into())
}

pub trait Work: Send + Sync + 'static {
    fn answer(&self, frame: Frame) -> Result<Answer>;
}

pub fn done_as_asked(what: What, mut from: impl Read, to: impl Write + Send + 'static) -> Result<()> {
    let Some(Frame { kind: KEY, bytes, .. }) = receive(&mut from)? else {
        return Err(unknown());
    };
    let (key, place) = bytes.split_at_checked(KEY_SIZE).ok_or_else(unknown)?;
    let sealing = Sealing::new(key, place)?;
    match what {
        What::Pack { folder } => listen(from, to, Packing::of(folder, sealing)?),
        What::Unpack { folder } => listen(from, to, Unpacking::into(folder, sealing)?),
    }
}

/// Until the input is closed. Whoever closes it has all they wanted: what is still going on then ends with the program.
fn listen(mut from: impl Read, to: impl Write + Send + 'static, work: impl Work) -> Result<()> {
    let (work, to) = (Arc::new(work), Arc::new(Mutex::new(to)));
    while let Some(frame) = receive(&mut from)? {
        let (work, to) = (work.clone(), to.clone());
        // Each is at work in a part of its own, and Loft asks for a few at a time.
        spawn(move || {
            let number = frame.number;
            let (kind, bytes) = work
                .answer(frame)
                .unwrap_or_else(|problem| (FAILED, problem.to_string().into()));
            let _ = send(&mut *held(&to), kind, number, &bytes);
        });
    }
    Ok(())
}

#[derive(Deserialize)]
struct ToKeep {
    put: Address,
    get: Address,
}

struct Packing {
    sealing: Sealing,
    bucket: Bucket,
    /// Nothing after the last one.
    parts: Mutex<Receiver<Result<Option<Vec<u8>>>>>,
    /// Encrypted once, so that one that is sent again is the same.
    kept: Mutex<HashMap<u32, Bytes>>,
}

impl Packing {
    fn of(folder: PathBuf, sealing: Sealing) -> Result<Self> {
        let (to, parts) = sync_channel(0);
        spawn(move || {
            let done = pack(OsStr::new("tar"), &folder, &mut |part| {
                to.send(Ok(Some(part)))
                    .map_err(|_| Problem::said("Nobody takes the archive any more"))
            });
            let _ = to.send(done.map(|()| None));
        });
        Ok(Self {
            sealing,
            bucket: Bucket::new()?,
            parts: Mutex::new(parts),
            kept: Mutex::default(),
        })
    }

    fn part(&self, number: u32) -> Result<Bytes> {
        held(&self.kept).get(&number).cloned().ok_or_else(unknown)
    }
}

impl Work for Packing {
    fn answer(&self, Frame { kind, number, bytes }: Frame) -> Result<Answer> {
        match kind {
            NEXT => {
                let Some(part) = held(&self.parts).recv().map_err(|_| unknown())?? else {
                    return Ok(silent(END));
                };
                let sealed = Bytes::from(self.sealing.seal(number, &part)?);
                let offer = serde_json::json!({
                    "size": part.len(),
                    "sha256": sha256(&part),
                    "sealed": sha256(&sealed),
                });
                held(&self.kept).insert(number, sealed);
                Ok((OFFER, offer.to_string().into()))
            }
            DIRECT => {
                let ToKeep { put, get } = serde_json::from_slice(&bytes)?;
                if let Err(why) = self.bucket.keep(put, get, self.part(number)?) {
                    return Ok(missed(why));
                }
                held(&self.kept).remove(&number);
                Ok(silent(DONE))
            }
            SEND => {
                let part = self.part(number)?;
                held(&self.kept).remove(&number);
                Ok((PART, part))
            }
            _ => Err(unknown()),
        }
    }
}

/// Parts that wait for those before them, and how unpacking them went.
#[derive(Default)]
struct Waiting {
    parts: BTreeMap<u32, Vec<u8>>,
    end: Option<u32>,
    done: Option<Result<()>>,
}

#[derive(Default)]
struct Queue {
    now: Mutex<Waiting>,
    changed: Condvar,
}

impl Queue {
    fn change(&self, change: impl FnOnce(&mut Waiting)) {
        change(&mut held(&self.now));
        self.changed.notify_all();
    }

    fn once<A>(&self, mut is_so: impl FnMut(&mut Waiting) -> Option<A>) -> A {
        let mut now = held(&self.now);
        loop {
            if let Some(found) = is_so(&mut now) {
                return found;
            }
            now = self.changed.wait(now).unwrap_or_else(PoisonError::into_inner);
        }
    }

    /// Hands a part over, and comes back once it is taken, so that only a few wait here.
    fn hand_over(&self, number: u32, part: Vec<u8>) -> Result<()> {
        self.change(|now| {
            now.parts.insert(number, part);
        });
        self.once(|now| match &now.done {
            Some(done) => Some(done.clone()),
            None => (!now.parts.contains_key(&number)).then_some(Ok(())),
        })
    }
}

/// What is in the parts as one stream, in their order.
struct InOrder {
    queue: Arc<Queue>,
    next: u32,
    now: Cursor<Vec<u8>>,
}

impl Read for InOrder {
    fn read(&mut self, into: &mut [u8]) -> std::io::Result<usize> {
        loop {
            match self.now.read(into) {
                Ok(0) => {}
                done => return done,
            }
            let next = self.next;
            let Some(part) = self.queue.once(|now| match now.parts.remove(&next) {
                Some(part) => Some(Some(part)),
                None => (now.end == Some(next)).then_some(None),
            }) else {
                return Ok(0);
            };
            self.queue.changed.notify_all();
            self.now = Cursor::new(part);
            self.next += 1;
        }
    }
}

#[derive(Deserialize)]
struct ToTake {
    get: Address,
}

struct Unpacking {
    sealing: Sealing,
    bucket: Bucket,
    queue: Arc<Queue>,
}

impl Unpacking {
    fn into(folder: PathBuf, sealing: Sealing) -> Result<Self> {
        let queue = Arc::new(Queue::default());
        let parts = InOrder {
            queue: queue.clone(),
            next: 0,
            now: Cursor::default(),
        };
        let told = queue.clone();
        spawn(move || {
            let done = unpack(OsStr::new("tar"), &folder, parts);
            told.change(|now| now.done = Some(done));
        });
        Ok(Self {
            sealing,
            bucket: Bucket::new()?,
            queue,
        })
    }
}

impl Work for Unpacking {
    fn answer(&self, Frame { kind, number, bytes }: Frame) -> Result<Answer> {
        match kind {
            DIRECT => {
                let ToTake { get } = serde_json::from_slice(&bytes)?;
                let part = match self.bucket.take(get, PART_SIZE + SEAL_SIZE) {
                    Ok(sealed) => self.sealing.open(number, sealed).ok_or(Missed::OtherBytes),
                    Err(why) => Err(why),
                };
                match part {
                    Ok(part) => self.queue.hand_over(number, part)?,
                    Err(why) => return Ok(missed(why)),
                }
                Ok(silent(DONE))
            }
            PART => {
                let part = self
                    .sealing
                    .open(number, bytes)
                    .ok_or_else(|| Problem::said("A part of the archive was changed"))?;
                self.queue.hand_over(number, part)?;
                Ok(silent(DONE))
            }
            END => {
                self.queue.change(|now| now.end = Some(number));
                self.queue.once(|now| now.done.clone())?;
                Ok(silent(END))
            }
            _ => Err(unknown()),
        }
    }
}

#[cfg(test)]
#[cfg(unix)]
mod tests {
    use std::io::{BufRead, BufReader, PipeReader, PipeWriter, pipe};
    use std::net::{TcpListener, TcpStream};
    use std::path::Path;
    use std::thread::JoinHandle;

    use super::*;

    const ARCHIVE_KEY: [u8; KEY_SIZE] = [7; KEY_SIZE];
    const PLACE: &str = "machines/a/b/0-";

    /// The program at work, and Loft as it asks it.
    struct Talk {
        asks: PipeWriter,
        answers: PipeReader,
        program: JoinHandle<Result<()>>,
    }

    impl Talk {
        fn about(what: What) -> Self {
            let (from, mut asks) = pipe().unwrap();
            let (answers, to) = pipe().unwrap();
            let program = spawn(move || done_as_asked(what, from, to));
            send(&mut asks, KEY, 0, &[&ARCHIVE_KEY, PLACE.as_bytes()].concat()).unwrap();
            Self { asks, answers, program }
        }

        fn ask(&mut self, kind: u8, number: u32, bytes: &[u8]) {
            send(&mut self.asks, kind, number, bytes).unwrap();
        }

        fn answer(&mut self) -> (u8, u32, Vec<u8>) {
            let Frame { kind, number, bytes } = receive(&mut self.answers).unwrap().unwrap();
            (kind, number, bytes)
        }

        fn end(self) {
            drop(self.asks);
            self.program.join().unwrap().unwrap();
        }
    }

    type Objects = Arc<Mutex<HashMap<String, Vec<u8>>>>;

    /// A storage that does to each request what `how` says of it, and where it is.
    fn storage(how: fn(&str) -> How) -> (String, Objects) {
        let listening = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}", listening.local_addr().unwrap());
        let objects = Objects::default();
        let all = objects.clone();
        spawn(move || {
            for request in listening.incoming() {
                let all = all.clone();
                spawn(move || answered(request.unwrap(), &all, how));
            }
        });
        (address, objects)
    }

    enum How {
        Well,
        Refuses,
        BreaksOff,
        ChangesIt,
    }

    fn answered(mut with: TcpStream, all: &Objects, how: fn(&str) -> How) -> Option<()> {
        let mut from = BufReader::new(with.try_clone().ok()?);
        let mut head = String::new();
        while !head.ends_with("\r\n\r\n") {
            from.read_line(&mut head).ok()?;
        }
        let (method, rest) = head.split_once(' ')?;
        let name = rest.split(' ').next()?.to_owned();
        let size = head
            .lines()
            .find_map(|line| line.strip_prefix("content-length: "))
            .map_or(0, |size| size.parse().unwrap());
        let does = how(method);
        if let How::BreaksOff = does {
            let _ = from.read(&mut vec![0; size.min(1000)]);
            let _ = with.write_all(b"HTTP/1.1 200 OK\r\ncontent-length: 100000\r\n\r\nsome");
            return None;
        }
        let mut body = vec![0; size];
        from.read_exact(&mut body).ok()?;
        let (status, mut said) = match (does, method) {
            (How::Refuses, _) => (403, Vec::new()),
            (_, "PUT") => {
                held(all).insert(name, body);
                (200, Vec::new())
            }
            _ => held(all)
                .get(&name)
                .map_or((404, Vec::new()), |found| (200, found.clone())),
        };
        if let (How::ChangesIt, Some(byte)) = (how(method), said.last_mut()) {
            *byte ^= 1;
        }
        let head = format!(
            "HTTP/1.1 {status} It\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
            said.len()
        );
        with.write_all(head.as_bytes()).ok()?;
        with.write_all(&said).ok()
    }

    fn at(storage: &str, number: u32) -> Vec<u8> {
        let address = serde_json::json!({ "url": format!("{storage}/{number}"), "headers": {} });
        serde_json::json!({ "put": address, "get": address }).to_string().into()
    }

    /// Which doesn't get smaller, and is packed into more than one part.
    fn large_in(folder: &Path) -> Vec<u8> {
        let mut large = vec![0; PART_SIZE + 1000];
        ring::rand::SecureRandom::fill(&ring::rand::SystemRandom::new(), &mut large).unwrap();
        std::fs::create_dir_all(folder).unwrap();
        std::fs::write(folder.join("large"), &large).unwrap();
        large
    }

    fn offered(bytes: &[u8]) -> (usize, String, String) {
        #[derive(Deserialize)]
        struct Offer {
            size: usize,
            sha256: String,
            sealed: String,
        }
        let Offer { size, sha256, sealed } = serde_json::from_slice(bytes).unwrap();
        (size, sha256, sealed)
    }

    #[test]
    fn brings_parts_to_a_storage_and_has_them_from_there() {
        let place = tempfile::tempdir().unwrap();
        let (from, to) = (place.path().join("from"), place.path().join("to"));
        let large = large_in(&from);
        let (storage, objects) = storage(|_| How::Well);

        let mut packing = Talk::about(What::Pack { folder: from });
        for number in 0..2 {
            packing.ask(NEXT, number, &[]);
            let (kind, _, offer) = packing.answer();
            assert_eq!(kind, OFFER);
            packing.ask(DIRECT, number, &at(&storage, number));
            assert_eq!(packing.answer(), (DONE, number, vec![]));
            let sealed = held(&objects)[&format!("/{number}")].clone();
            let sealing = Sealing::new(&ARCHIVE_KEY, PLACE.as_bytes()).unwrap();
            let part = sealing.open(number, sealed.clone()).unwrap();
            assert_eq!(offered(&offer), (part.len(), sha256(&part), sha256(&sealed)));
        }
        packing.ask(NEXT, 2, &[]);
        assert_eq!(packing.answer(), (END, 2, vec![]));
        packing.end();

        let mut unpacking = Talk::about(What::Unpack { folder: to.clone() });
        // In whatever order they come.
        unpacking.ask(DIRECT, 1, &at(&storage, 1));
        unpacking.ask(DIRECT, 0, &at(&storage, 0));
        let mut done = [unpacking.answer(), unpacking.answer()];
        done.sort();
        assert_eq!(done, [(DONE, 0, vec![]), (DONE, 1, vec![])]);
        unpacking.ask(END, 2, &[]);
        assert_eq!(unpacking.answer(), (END, 2, vec![]));
        unpacking.end();
        assert!(std::fs::read(to.join("large")).unwrap() == large);
    }

    #[test]
    fn sends_the_same_bytes_through_loft_that_did_not_get_to_the_storage() {
        let place = tempfile::tempdir().unwrap();
        let (from, to) = (place.path().join("from"), place.path().join("to"));
        let large = large_in(&from);
        let gone = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap();
        let (changing, objects) = storage(|method| if method == "GET" { How::ChangesIt } else { How::Well });
        let ways = [
            (storage(|_| How::Refuses).0, [2, 1, 147]),
            (storage(|_| How::BreaksOff).0, [0, 0, 0]),
            (format!("http://{gone}"), [0, 0, 0]),
            (changing, [3, 0, 0]),
        ];

        let mut packing = Talk::about(What::Pack { folder: from });
        let mut parts = Vec::new();
        for number in 0..2 {
            packing.ask(NEXT, number, &[]);
            let (_, _, offer) = packing.answer();
            for (storage, why) in &ways {
                packing.ask(DIRECT, number, &at(storage, number));
                assert_eq!(packing.answer(), (MISSED, number, why.to_vec()), "{storage}");
            }
            packing.ask(SEND, number, &[]);
            let (kind, _, sealed) = packing.answer();
            assert_eq!(kind, PART);
            assert_eq!(sha256(&sealed), offered(&offer).2);
            assert!(held(&objects)[&format!("/{number}")] == sealed);
            parts.push(sealed);
        }
        packing.ask(SEND, 1, &[]);
        assert_eq!(packing.answer().0, FAILED);
        packing.end();

        let mut unpacking = Talk::about(What::Unpack { folder: to.clone() });
        for (number, part) in (0..).zip(&parts) {
            for (storage, why) in &ways {
                unpacking.ask(DIRECT, number, &at(storage, number));
                assert_eq!(unpacking.answer(), (MISSED, number, why.to_vec()), "{storage}");
            }
            unpacking.ask(PART, number, part);
            assert_eq!(unpacking.answer(), (DONE, number, vec![]));
        }
        unpacking.ask(END, 2, &[]);
        assert_eq!(unpacking.answer().0, END);
        unpacking.end();
        assert!(std::fs::read(to.join("large")).unwrap() == large);
    }

    #[test]
    fn unpacks_no_parts_that_are_not_all_of_it_in_their_order() {
        let place = tempfile::tempdir().unwrap();
        let from = place.path().join("from");
        large_in(&from);
        let mut packing = Talk::about(What::Pack { folder: from });
        let mut parts = Vec::new();
        for number in 0..2 {
            packing.ask(NEXT, number, &[]);
            packing.answer();
            packing.ask(SEND, number, &[]);
            parts.push(packing.answer().2);
        }
        packing.end();

        for (sent, says) in [
            (vec![&parts[1], &parts[0]], "was changed"),
            (vec![&parts[0]], "ends too early"),
            (vec![], "ends too early"),
        ] {
            let mut unpacking = Talk::about(What::Unpack {
                folder: place.path().join("to"),
            });
            let end = u32::try_from(sent.len()).unwrap();
            let mut last = (DONE, 0, vec![]);
            for (number, part) in (0..).zip(sent) {
                if last.0 == DONE {
                    unpacking.ask(PART, number, part);
                    last = unpacking.answer();
                }
            }
            if last.0 == DONE {
                unpacking.ask(END, end, &[]);
                last = unpacking.answer();
            }
            let words = String::from_utf8(last.2).unwrap();
            assert!(last.0 == FAILED && words.contains(says), "{says}: {words}");
            unpacking.end();
        }
    }
}
