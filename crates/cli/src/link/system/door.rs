//! Runs in the sandbox for as long as it is there, and lets the keeper in. Who comes says in a first line what they want:
//! `pi-env <sha256> <token>` for one of their own, `port <number>` to reach what listens on it, `owns <number>
//! <processes>` to hear whether all of these are in here, `hello` to hear by which rules this is closed, or `stop`.

use std::io::{self, Read, Write};
use std::net::{Ipv4Addr, Ipv6Addr, Shutdown, TcpListener, TcpStream};
use std::os::fd::{AsFd, OwnedFd};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::thread;

use loft_resident::problem::{Problem, Result};
use rustix::event::{PollFd, PollFlags, poll};
use rustix::io::Errno;
use rustix::process::{Pid, test_kill_process};

use super::Inside;
use super::running::running;
use super::unix::Door;

pub fn door(about: &str) -> Result<()> {
    let door: Arc<Door> = Arc::new(serde_json::from_str(about)?);
    ending::prepare()?;
    let listening = UnixListener::from(io::stdin().as_fd().try_clone_to_owned()?);
    let proxy = TcpListener::bind((Ipv4Addr::LOCALHOST, door.port))
        .map_err(|error| Problem::said(format!("The port {} for the network: {error}", door.port)))?;
    let to = door.clone();
    thread::spawn(move || {
        for one in proxy.incoming().flatten() {
            let to = to.clone();
            thread::spawn(move || lead(one, &to.out));
        }
    });
    for one in listening.incoming() {
        let (one, door) = (one?, door.clone());
        thread::spawn(move || {
            if let Err(error) = answer(one, &door) {
                eprintln!("{error}");
            }
        });
    }
    Ok(())
}

fn answer(mut one: UnixStream, door: &Door) -> Result<()> {
    let line = first_line(&mut one)?;
    match line.split(' ').collect::<Vec<_>>()[..] {
        ["pi-env", program, token] => {
            let mut daemon = Command::new(door.programs.join(program).join("pi-env"))
                .args(["serve", "--token", token])
                .current_dir(&door.home)
                .stdin(Stdio::from(OwnedFd::from(one.try_clone()?)))
                .stdout(Stdio::from(OwnedFd::from(one)))
                .spawn()
                .map_err(|error| Problem::said(format!("pi-env {program}: {error}")))?;
            let _ = daemon.wait();
        }
        ["port", port] => {
            let port = port.parse().map_err(|_| Problem::said("That is no port"))?;
            reach(one, port, door.port)?;
        }
        ["owns", port, processes] => {
            let is_ours = |one: &str| {
                let one = one.parse().ok().and_then(Pid::from_raw);
                // The system lets a signal through only to what is in here too.
                one.is_some_and(|one| test_kill_process(one).is_ok())
            };
            one.write_all(if port == door.port.to_string() {
                b"forbidden\n"
            } else if processes.split(',').all(is_ours) {
                b"yes\n"
            } else {
                b"no\n"
            })?;
        }
        ["hello"] => {
            let inside = Inside {
                digest: door.digest.clone(),
                tickets: door.tickets.clone(),
                running: running(&door.tmp),
            };
            serde_json::to_writer(&mut one, &inside)?;
            one.write_all(b"\n")?;
        }
        ["stop"] => {
            ending::end_all();
            one.write_all(b"stopped\n")?;
            std::process::exit(0);
        }
        _ => {
            return Err(Problem::said(
                "Somebody came to the door and said nothing that it knows",
            ));
        }
    }
    Ok(())
}

/// Joins who came with what listens there, once it has said that somebody does.
fn reach(mut outside: UnixStream, port: u16, proxy: u16) -> Result<()> {
    if port == proxy {
        return Ok(outside.write_all(b"forbidden\n")?);
    }
    // Some listen on one of the two alone.
    let Ok(inside) =
        TcpStream::connect((Ipv4Addr::LOCALHOST, port)).or_else(|_| TcpStream::connect((Ipv6Addr::LOCALHOST, port)))
    else {
        return Ok(outside.write_all(b"nobody\n")?);
    };
    outside.write_all(b"opened\n")?;
    let (mut answers, mut back) = (inside.try_clone()?, outside.try_clone()?);
    let up = thread::spawn(move || {
        let _ = io::copy(&mut answers, &mut back);
        let _ = back.shutdown(Shutdown::Write);
    });
    if io::copy(&mut outside, &mut &inside).is_err() {
        // It reads no more, but may still have something to say.
        let _ = io::copy(&mut outside, &mut io::sink());
    }
    let _ = inside.shutdown(Shutdown::Write);
    // Whoever has said all may still listen. Once they are gone, nobody does.
    let mut gone = [PollFd::new(&outside, PollFlags::empty())];
    while let Err(Errno::INTR) = poll(&mut gone, None) {}
    let _ = inside.shutdown(Shutdown::Both);
    let _ = up.join();
    Ok(())
}

/// Byte by byte: what comes after the line is for pi-env, which gets the connection itself.
fn first_line(from: &mut impl Read) -> Result<String> {
    let mut line = Vec::new();
    let mut byte = [0];
    while line.len() < 1024 {
        from.read_exact(&mut byte)?;
        if byte[0] == b'\n' {
            return String::from_utf8(line).map_err(|error| Problem::said(error.to_string()));
        }
        line.push(byte[0]);
    }
    Err(Problem::said("A first line at the door has no end"))
}

/// Joins a connection inside with the proxy outside.
fn lead(inside: TcpStream, out: &Path) {
    let Ok(outside) = UnixStream::connect(out) else { return };
    let (Ok(mut from), Ok(mut to)) = (inside.try_clone(), outside.try_clone()) else {
        return;
    };
    let up = thread::spawn(move || {
        let _ = io::copy(&mut from, &mut to);
        let _ = to.shutdown(Shutdown::Write);
    });
    let (mut from, mut to) = (outside, inside);
    let _ = io::copy(&mut from, &mut to);
    let _ = to.shutdown(Shutdown::Write);
    let _ = up.join();
}

#[cfg(target_os = "linux")]
mod ending {
    use std::thread;
    use std::time::Duration;

    use rustix::process::{WaitOptions, wait};

    use loft_resident::problem::{Problem, Result};

    /// The door is the first process of its namespace: who lost their parent becomes its child, and has to be waited for.
    pub fn prepare() -> Result<()> {
        if !rustix::process::getpid().is_init() {
            return Err(Problem::said(
                "The door is not the first process here, so ending it would not end the others",
            ));
        }
        thread::spawn(|| {
            loop {
                if wait(WaitOptions::empty()).is_err() {
                    thread::sleep(Duration::from_millis(200));
                }
            }
        });
        Ok(())
    }

    /// The system ends all others with the first one.
    pub fn end_all() {}
}

#[cfg(target_os = "macos")]
pub mod ending {
    use std::thread;
    use std::time::Duration;

    use rustix::io::Errno;
    use rustix::process::{Pid, Signal, getpid, getppid, kill_process, test_kill_process};

    use loft_resident::problem::{Problem, Result};

    /// The highest number that macOS gives to a process.
    const LAST: i32 = 99_999;

    /// `end_all` relies on the rules letting signals through only to what is in here too. The keeper is not, so if it
    /// could be reached, nothing here may go on.
    pub fn prepare() -> Result<()> {
        match getppid().map(test_kill_process) {
            Some(Err(Errno::PERM)) => Ok(()),
            _ => Err(Problem::said("The door is not closed in, so it does not open")),
        }
    }

    /// macOS has nothing that ends together with all in it, so it is tried with each number that a process may have.
    pub fn end_all() {
        // Again, for what was started while this went on. Those that ended and that nobody waited for are reached each time.
        let mut before = Vec::new();
        for _ in 0..20 {
            let others = (2..=LAST).filter_map(Pid::from_raw).filter(|one| *one != getpid());
            let reached: Vec<_> = others.filter(|one| kill_process(*one, Signal::KILL).is_ok()).collect();
            if reached == before {
                return;
            }
            before = reached;
            thread::sleep(Duration::from_millis(20));
        }
    }
}
