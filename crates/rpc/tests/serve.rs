//! What Effect's client shows to nobody: `programClient.test.ts` of the plugin microsandbox has the rest.
// In a workspace, `clippy.toml` allows them only in the tests themselves, and not in what helps those.
#![allow(clippy::panic, clippy::unwrap_used)]

use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use loft_rpc::{Call, Exit, Items};
use serde_json::{Value, json};
use tokio::io::DuplexStream;
use tokio::time::timeout;
use tokio_tungstenite::WebSocketStream;
use tokio_tungstenite::tungstenite::{Message, protocol::Role};

async fn count(call: Call, sent: Arc<AtomicU32>) -> Exit {
    match call.method() {
        "count" => {
            call.stream(|(), mut items: Items<u32>| async move {
                for number in 1..=3 {
                    items.send(number).await;
                    sent.store(number, Ordering::Relaxed);
                }
                Ok::<_, String>(())
            })
            .await
        }
        "panic" => call.plain(|()| async { panic!("too bad") as Result<(), String> }).await,
        _ => call.unknown(),
    }
}

/// The other side of it, and how many items were taken.
async fn served() -> (WebSocketStream<DuplexStream>, Arc<AtomicU32>) {
    let (ours, theirs) = tokio::io::duplex(1 << 16);
    let sent = Arc::new(AtomicU32::new(0));
    let counted = sent.clone();
    tokio::spawn(async move {
        let socket = WebSocketStream::from_raw_socket(theirs, Role::Server, None).await;
        loft_rpc::serve(socket, |call| count(call, counted.clone())).await
    });
    (WebSocketStream::from_raw_socket(ours, Role::Client, None).await, sent)
}

async fn say(socket: &mut WebSocketStream<DuplexStream>, message: Value) {
    socket
        .send(Message::binary(rmp_serde::to_vec_named(&message).unwrap()))
        .await
        .unwrap();
}

async fn hear(socket: &mut WebSocketStream<DuplexStream>) -> Value {
    let message = timeout(Duration::from_secs(5), socket.next())
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    rmp_serde::from_slice(&message.into_data()).unwrap()
}

fn request(id: impl Into<Value>, tag: &str, payload: Value) -> Value {
    json!({ "_tag": "Request", "id": id.into(), "tag": tag, "payload": payload, "headers": [] })
}

#[tokio::test]
async fn sends_no_more_of_a_stream_than_was_taken() {
    let (mut socket, sent) = served().await;
    say(&mut socket, request("7", "count", Value::Null)).await;
    for number in 1..=3 {
        let chunk = json!({ "_tag": "Chunk", "requestId": "7", "values": [number] });
        assert_eq!(hear(&mut socket).await, chunk);
        assert!(timeout(Duration::from_millis(50), socket.next()).await.is_err());
        assert_eq!(sent.load(Ordering::Relaxed), number - 1);
        say(&mut socket, json!({ "_tag": "Ack", "requestId": "7" })).await;
    }
    let exit = json!({ "_tag": "Exit", "requestId": "7", "exit": { "_tag": "Success", "value": null } });
    assert_eq!(hear(&mut socket).await, exit);
}

#[tokio::test]
async fn an_interrupt_ends_a_call_and_nothing_else() {
    let (mut socket, sent) = served().await;
    say(&mut socket, request(1, "count", Value::Null)).await;
    hear(&mut socket).await;
    say(
        &mut socket,
        json!({ "_tag": "Interrupt", "requestId": 1, "interruptors": [] }),
    )
    .await;
    let cause = json!([{ "_tag": "Interrupt", "fiberId": null }]);
    assert_eq!(hear(&mut socket).await["exit"]["cause"], cause);
    assert_eq!(sent.load(Ordering::Relaxed), 0);
    say(&mut socket, json!({ "_tag": "Ping" })).await;
    assert_eq!(hear(&mut socket).await, json!({ "_tag": "Pong" }));
}

#[tokio::test]
async fn a_call_that_breaks_is_answered_too() {
    let (mut socket, _) = served().await;
    let broken = [
        ("panic", Value::Null),
        ("panic", json!({ "more": 1 })),
        ("nothing", Value::Null),
    ];
    for (method, params) in broken {
        say(&mut socket, request(1, method, params)).await;
        assert_eq!(hear(&mut socket).await["exit"]["cause"][0]["_tag"], "Die");
    }
}

#[tokio::test(start_paused = true)]
async fn hangs_up_once_the_other_side_is_silent() {
    let (mut socket, _) = served().await;
    for _ in 0..10 {
        tokio::time::sleep(Duration::from_secs(5)).await;
        say(&mut socket, json!({ "_tag": "Ping" })).await;
        assert_eq!(hear(&mut socket).await, json!({ "_tag": "Pong" }));
    }
    let silent = tokio::time::Instant::now();
    assert!(!matches!(socket.next().await, Some(Ok(_))));
    assert_eq!(silent.elapsed().as_secs(), 20);
}
