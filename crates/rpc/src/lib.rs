//! What an `RpcClient` of Effect says, from the side of the one who answers. Its messages come as MessagePack, one to a
//! frame of the WebSocket.

use std::collections::HashMap;
use std::future::{self, Future};
use std::marker::PhantomData;
use std::panic::AssertUnwindSafe;
use std::sync::Arc;
use std::time::Duration;

use futures_util::{FutureExt, SinkExt, StreamExt, poll};
use rmpv::Value;
use rmpv::ext::from_value;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::sync::{Notify, mpsc};
use tokio::time::{Instant, sleep_until, timeout};
use tokio_tungstenite::WebSocketStream;
use tokio_tungstenite::tungstenite::{self, Message};
use tokio_util::task::JoinMap;

/// Effect's client asks every five seconds whether this side is there.
const SILENCE: Duration = Duration::from_secs(20);

/// Bytes, and not a list of numbers.
pub type Bytes = serde_bytes::ByteBuf;

/// A text that no log and no error is to show.
#[derive(Clone, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Secret(pub String);

impl std::fmt::Debug for Secret {
    fn fmt(&self, to: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        to.write_str("(secret)")
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(untagged)]
enum Id {
    Number(i64),
    Text(String),
}

/// `FromClientEncoded` of Effect.
#[derive(Deserialize)]
#[serde(tag = "_tag", rename_all_fields = "camelCase")]
enum Incoming {
    Request {
        id: Id,
        tag: String,
        payload: Option<Value>,
    },
    Ack {
        request_id: Id,
    },
    Interrupt {
        request_id: Id,
    },
    Ping,
    #[serde(other)]
    Other,
}

/// `FromServerEncoded` of Effect.
#[derive(Serialize)]
#[serde(tag = "_tag", rename_all_fields = "camelCase")]
enum Outgoing<'a, T, E> {
    Chunk { request_id: &'a Id, values: [T; 1] },
    Exit { request_id: &'a Id, exit: End<T, E> },
    Pong,
}

#[derive(Serialize)]
#[serde(tag = "_tag")]
enum End<T, E> {
    Success { value: T },
    Failure { cause: [Cause<E>; 1] },
}

#[derive(Serialize)]
#[serde(tag = "_tag", rename_all_fields = "camelCase")]
enum Cause<E> {
    Fail { error: E },
    Die { defect: String },
    Interrupt { fiber_id: Option<i64> },
}

fn frame<T: Serialize, E: Serialize>(message: &Outgoing<T, E>) -> Result<Vec<u8>, Problem> {
    Ok(rmp_serde::to_vec_named(message)?)
}

/// How a call ended, as it goes out.
pub struct Exit(Result<Vec<u8>, Problem>);

impl Exit {
    fn of<T: Serialize, E: Serialize>(id: &Id, result: Result<T, E>) -> Self {
        let exit = match result {
            Ok(value) => End::Success { value },
            Err(error) => End::Failure {
                cause: [Cause::Fail { error }],
            },
        };
        Self(frame(&Outgoing::Exit { request_id: id, exit }))
    }

    fn without(id: &Id, cause: Cause<()>) -> Self {
        let exit = End::<(), ()>::Failure { cause: [cause] };
        Self(frame(&Outgoing::Exit { request_id: id, exit }))
    }

    fn died(id: &Id, why: impl ToString) -> Self {
        Self::without(
            id,
            Cause::Die {
                defect: why.to_string(),
            },
        )
    }
}

/// Where a stream puts what it has.
pub struct Items<T> {
    id: Id,
    out: mpsc::Sender<Vec<u8>>,
    acked: Arc<Notify>,
    item: PhantomData<fn(T)>,
}

impl<T: Serialize> Items<T> {
    /// Returns once the other side has it, though nobody may have read it yet.
    pub async fn send(&mut self, item: T) {
        self.push(item).await;
        self.acked.notified().await;
    }

    /// Returns once it is on its way. Who sends many of these counts by itself how much the other side can hold.
    pub async fn push(&mut self, item: T) {
        let sent = match frame(&Outgoing::<_, ()>::Chunk {
            request_id: &self.id,
            values: [item],
        }) {
            Ok(chunk) => self.out.send(chunk).await.is_ok(),
            Err(_) => false,
        };
        if !sent {
            // The connection is gone, and this call is about to be dropped with it.
            future::pending::<()>().await;
        }
    }
}

/// A call as it came in. What `loft-rpc-build` makes knows its types.
pub struct Call {
    method: String,
    params: Value,
    id: Id,
    out: mpsc::Sender<Vec<u8>>,
    acked: Arc<Notify>,
}

impl Call {
    pub fn method(&self) -> &str {
        &self.method
    }

    /// One that this program does not know, as Loft is newer.
    pub fn unknown(self) -> Exit {
        Exit::died(&self.id, format!("There is no call {}", self.method))
    }

    pub async fn plain<P, T, E, F>(self, run: impl FnOnce(P) -> F) -> Exit
    where
        P: DeserializeOwned,
        T: Serialize,
        E: Serialize,
        F: Future<Output = Result<T, E>>,
    {
        match from_value(self.params) {
            Ok(params) => Exit::of(&self.id, run(params).await),
            Err(error) => Exit::died(&self.id, error),
        }
    }

    pub async fn stream<P, T, E, F>(self, run: impl FnOnce(P, Items<T>) -> F) -> Exit
    where
        P: DeserializeOwned,
        E: Serialize,
        F: Future<Output = Result<(), E>>,
    {
        let items = Items {
            id: self.id.clone(),
            out: self.out,
            acked: self.acked,
            item: PhantomData,
        };
        match from_value(self.params) {
            Ok(params) => Exit::of(&self.id, run(params, items).await),
            Err(error) => Exit::died(&self.id, error),
        }
    }
}

#[derive(Debug, thiserror::Error)]
pub enum Problem {
    #[error("the connection broke: {0}")]
    Connection(#[from] tungstenite::Error),
    #[error("the other side does not answer any more")]
    Silent,
    #[error("it said what nobody understands: {0}")]
    Unclear(#[from] rmp_serde::decode::Error),
    #[error("this cannot be said: {0}")]
    Unsaid(#[from] rmp_serde::encode::Error),
}

/// Answers until the other side closes the connection, or is not heard any more. Each call runs by itself, and is dropped where it stands when it
/// is interrupted or the connection ends. All that a call does before it waits for the first time is done in the order
/// in which the calls came.
pub async fn serve<S, F>(socket: WebSocketStream<S>, answer: impl Fn(Call) -> F) -> Result<(), Problem>
where
    S: AsyncRead + AsyncWrite + Unpin,
    F: Future<Output = Exit> + Send + 'static,
{
    let (mut sink, mut stream) = socket.split();
    let (out, mut outgoing) = mpsc::channel(4);
    let mut calls = JoinMap::new();
    let mut acks: HashMap<Id, Arc<Notify>> = HashMap::new();
    let mut heard = Instant::now();

    loop {
        let message = tokio::select! {
            // What a call has said goes out before the end of it does.
            biased;
            Some(message) = outgoing.recv() => message,
            Some((id, ended)) = calls.join_next() => {
                acks.remove(&id);
                let interrupted = |_| Exit::without(&id, Cause::Interrupt { fiber_id: None });
                ended.unwrap_or_else(interrupted).0?
            }
            incoming = stream.next() => {
                heard = Instant::now();
                let bytes = match incoming.transpose()? {
                    None | Some(Message::Close(_)) => return Ok(()),
                    Some(Message::Binary(bytes)) => bytes,
                    Some(_) => continue,
                };
                match rmp_serde::from_slice(&bytes)? {
                    Incoming::Ping => frame(&Outgoing::<(), ()>::Pong)?,
                    Incoming::Ack { request_id } => {
                        if let Some(acked) = acks.get(&request_id) {
                            acked.notify_one();
                        }
                        continue;
                    }
                    Incoming::Interrupt { request_id } => {
                        calls.abort(&request_id);
                        continue;
                    }
                    Incoming::Other => continue,
                    Incoming::Request { id, tag, payload } => {
                        let acked = Arc::new(Notify::new());
                        acks.insert(id.clone(), acked.clone());
                        let params = payload.unwrap_or(Value::Nil);
                        let call = answer(Call { method: tag, params, id: id.clone(), out: out.clone(), acked });
                        let call = AssertUnwindSafe(call).catch_unwind();
                        let own = id.clone();
                        let mut call = Box::pin(call.map(move |exit| exit.unwrap_or_else(|_| Exit::died(&own, "It panicked"))));
                        match poll!(&mut call) {
                            std::task::Poll::Ready(exit) => calls.spawn(id, future::ready(exit)),
                            std::task::Poll::Pending => calls.spawn(id, call),
                        }
                        continue;
                    }
                }
            }
            () = sleep_until(heard + SILENCE) => return Err(Problem::Silent),
        };
        let sent = timeout(SILENCE, sink.send(Message::binary(message))).await;
        sent.map_err(|_| Problem::Silent)??;
    }
}
