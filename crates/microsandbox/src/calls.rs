//! Staying connected with one Loft. While that is updated it has two servers for a moment, and then both have a
//! connection: the one that ends says `another`, is served until it hangs up, and the next one is called meanwhile.

use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use loft_resident::call::{Tries, call};
use loft_resident::loft::Loft;
use loft_resident::problem::{Problem, Result};
use tokio::sync::mpsc;
use tokio::time::sleep;

use crate::protocol::{Rpcs, answer};

/// Where Loft waits for its calls.
const PATH: &str = "/api/program/loft-microsandbox";
/// After Loft has sent it away. Somebody may allow it again.
const AFTER_REFUSAL: Duration = Duration::from_secs(5 * 60);

/// What Loft says of the connection, and not of a machine.
#[derive(Debug, PartialEq)]
pub enum Word {
    Welcome,
    Refused(String),
    Another,
    Leave,
}

/// Calls once, and answers until Loft hangs up. What it answers goes by the Loft that it has met.
pub async fn serve<R: Rpcs>(loft: &Loft, answers: impl FnOnce(Loft) -> R) -> Result<()> {
    let (socket, met) = call(loft, PATH).await?;
    let answers = Arc::new(answers(met));
    let served = loft_rpc::serve(socket, |call| answer(answers.clone(), call)).await;
    served.map_err(|problem| Problem::said(problem.to_string()))
}

/// Calls again and again, until Loft says `leave`. Each connection has answers of its own, so what one server reads and
/// writes is nothing to the other.
pub async fn stay<R: Rpcs>(
    loft: Loft,
    answers: impl Fn(Loft) -> R + Send + Sync + 'static,
    mut words: mpsc::UnboundedReceiver<Word>,
) {
    let mut tries = Tries::default();
    // As it was met last: its key may have changed.
    let (last, answers) = (Arc::new(Mutex::new(loft)), Arc::new(answers));
    loop {
        let (last, answers) = (last.clone(), answers.clone());
        let mut serving = tokio::spawn(async move {
            let loft = last.lock().unwrap_or_else(PoisonError::into_inner).clone();
            let met = |met: Loft| {
                last.lock().unwrap_or_else(PoisonError::into_inner).clone_from(&met);
                answers(met)
            };
            serve(&loft, met).await
        });
        let mut wait = None;
        loop {
            tokio::select! {
                // It has said all that it had to say.
                biased;
                Some(word) = words.recv() => match word {
                    Word::Welcome => tries.begin_anew(),
                    Word::Refused(why) => {
                        eprintln!("{why}");
                        wait = Some(AFTER_REFUSAL);
                    }
                    // This one goes on by itself.
                    Word::Another => break,
                    Word::Leave => return,
                },
                ended = &mut serving => {
                    if let Ok(Err(problem)) = ended {
                        eprintln!("{problem}");
                    }
                    break;
                }
            }
        }
        sleep(wait.unwrap_or_else(|| tries.next_wait())).await;
    }
}
