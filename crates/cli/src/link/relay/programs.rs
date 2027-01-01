use std::collections::HashSet;
use std::sync::Arc;

use loft_resident::problem::{Problem, Result};
use tokio::sync::{mpsc, watch};
use tokio_tungstenite::tungstenite::Message;

use crate::link::keeper::Keeper;
use crate::link::words::ProgramWord;
use crate::update;

use super::wire::message;

const PROGRAM_SIZE: u64 = 64 * 1024 * 1024;

/// A program that Loft wants to have in the place of this one.
pub(super) struct Newer {
    pub(super) sha256: String,
    pub(super) signature: String,
}

/// A program that Loft is sending.
struct Coming {
    sha256: String,
    size: u64,
    got: Vec<u8>,
}

/// The programs that this computer has asked Loft for, one of which may be on its way.
pub(super) struct Programs {
    pub(super) asked: HashSet<String>,
    coming: Option<Coming>,
    pub(super) newer: Option<Newer>,
    /// Told whenever one has come, with its hash if it could not be kept.
    pub(super) came: watch::Sender<Option<String>>,
}

impl Programs {
    pub(super) fn new() -> Self {
        Self {
            asked: HashSet::new(),
            coming: None,
            newer: None,
            came: watch::channel(None).0,
        }
    }

    /// Whether Loft is to be asked for it now.
    pub(super) fn lacks(&mut self, keeper: &Keeper, sha256: &str) -> bool {
        !keeper.has(sha256) && self.asked.insert(sha256.to_owned())
    }

    pub(super) fn begin(&mut self, sha256: String, size: u64) -> Result<()> {
        if !self.asked.contains(&sha256) || size == 0 || size > PROGRAM_SIZE {
            return Err(Problem::said("Loft sent a file that wasn't requested"));
        }
        self.coming = Some(Coming {
            sha256,
            size,
            got: Vec::new(),
        });
        Ok(())
    }

    /// Takes the next bytes, and keeps the program once it is whole. One that is to be in the place of this one is handed on.
    pub(super) fn take(&mut self, keeper: &Keeper, bytes: &[u8]) -> Result<Option<(Newer, Vec<u8>)>> {
        let Some(coming) = &mut self.coming else {
            return Ok(None);
        };
        coming.got.extend_from_slice(bytes);
        let size = coming.got.len() as u64;
        if size > coming.size {
            return Err(Problem::said("Loft sent more data than announced"));
        }
        if size == coming.size
            && let Some(Coming { sha256, got, .. }) = self.coming.take()
        {
            self.asked.remove(&sha256);
            if let Some(newer) = self.newer.take_if(|newer| newer.sha256 == sha256) {
                return Ok(Some((newer, got)));
            }
            let kept = keeper.keep(&sha256, &got);
            keeper.tell(|state| state.trouble = kept.as_ref().err().map(Problem::to_string));
            self.came.send_replace(kept.err().map(|_| sha256));
        }
        Ok(None)
    }
}

/// If all goes well this process ends, and the next one says its version as it calls.
pub(super) async fn renew(
    keeper: Arc<Keeper>,
    Newer { sha256, signature }: Newer,
    bytes: Vec<u8>,
    words: mpsc::Sender<Message>,
) {
    let taken = update::take_signed(&keeper.place, &bytes, &sha256, &signature).await;
    if let Err(problem) = taken
        && let Ok(word) = message(&ProgramWord::NotUpdated {
            reason: problem.to_string(),
        })
    {
        let _ = words.send(word).await;
    }
}
