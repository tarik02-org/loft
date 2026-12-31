//! Runs in the sandbox for as long as it is there, and lets the keeper in. It calls the keeper, who says in a first line
//! what they want: `pi-env <sha256> <token>` for one of their own, `owns <process>` to hear whether that is in here,
//! `hello` to hear by which rules this is closed, or `stop`.

use std::path::PathBuf;
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;

use loft_resident::problem::{Problem, Result};
use loft_sandbox::{call, is_in_here};
use serde::{Deserialize, Serialize};
use tokio::io::{AsyncReadExt, AsyncWriteExt, copy, split};
use tokio::net::windows::named_pipe::NamedPipeClient;
use tokio::process::Command;
use tokio::sync::Semaphore;
use tokio::time::sleep;

use super::super::Inside;
use super::super::running::running;

/// How many calls are open on which nothing was said yet.
const SPARE: usize = 4;
/// Until it is tried again, while no keeper is there.
const AGAIN: Duration = Duration::from_millis(250);

/// What the door needs to know, as its one argument.
#[derive(Serialize, Deserialize)]
pub struct Door {
    pub digest: String,
    pub tickets: String,
    pub home: PathBuf,
    pub tmp: PathBuf,
    pub programs: PathBuf,
    /// Where the keeper is called.
    pub pipe: String,
}

pub fn door(about: &str) -> Result<()> {
    let door: Arc<Door> = Arc::new(serde_json::from_str(about)?);
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build()?;
    runtime.block_on(async {
        let spare = Arc::new(Semaphore::new(SPARE));
        while let Ok(place) = spare.clone().acquire_owned().await {
            let mut one = loop {
                match call(&door.pipe) {
                    Ok(one) => break one,
                    Err(_) => sleep(AGAIN).await,
                }
            };
            let door = door.clone();
            tokio::spawn(async move {
                let line = first_line(&mut one).await;
                drop(place);
                // Without a line the keeper has gone, and another one may come.
                let Ok(line) = line else { return };
                if let Err(error) = answer(one, &line, &door).await {
                    eprintln!("{error}");
                }
            });
        }
        Ok(())
    })
}

async fn answer(mut one: NamedPipeClient, line: &str, door: &Door) -> Result<()> {
    match line.split(' ').collect::<Vec<_>>()[..] {
        ["pi-env", program, token] => {
            let mut daemon = Command::new(door.programs.join(program).join("pi-env.exe"))
                .args(["serve", "--token", token])
                .current_dir(&door.home)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .spawn()
                .map_err(|error| Problem::said(format!("pi-env {program}: {error}")))?;
            let (Some(mut into), Some(mut out)) = (daemon.stdin.take(), daemon.stdout.take()) else {
                return Err(Problem::said("pi-env cannot be spoken to"));
            };
            let (mut from, mut to) = split(one);
            // Once the keeper has gone, it has no input any more and ends.
            let up = tokio::spawn(async move { copy(&mut from, &mut into).await });
            let _ = copy(&mut out, &mut to).await;
            up.abort();
            let _ = up.await;
            drop(to);
            daemon.wait().await?;
        }
        ["owns", process] => {
            let is_ours = process
                .parse()
                .is_ok_and(|process| is_in_here(process).unwrap_or(false));
            one.write_all(if is_ours { b"yes\n" } else { b"no\n" }).await?;
        }
        ["hello"] => {
            let inside = Inside {
                digest: door.digest.clone(),
                tickets: door.tickets.clone(),
                running: running(&door.tmp),
            };
            let mut said = serde_json::to_vec(&inside)?;
            said.push(b'\n');
            one.write_all(&said).await?;
        }
        // All in the sandbox ends with its first program.
        ["stop"] => std::process::exit(0),
        _ => return Err(Problem::said("The keeper said nothing that the door knows")),
    }
    Ok(())
}

/// Byte by byte: what comes after the line is for pi-env.
async fn first_line(from: &mut NamedPipeClient) -> Result<String> {
    let mut line = Vec::new();
    while line.len() < 1024 {
        match from.read_u8().await? {
            b'\n' => return String::from_utf8(line).map_err(|error| Problem::said(error.to_string())),
            byte => line.push(byte),
        }
    }
    Err(Problem::said("A first line at the door has no end"))
}
