//! Stands for Loft: takes the program's call, says what a server says, and speaks with pi-env through it.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use data_encoding::{BASE64, HEXLOWER};
use futures_util::{SinkExt, StreamExt};
use loft_resident::loft::crypto;
use rcgen::{CertificateParams, KeyPair, PublicKeyData};
use ring::digest::{SHA256, digest};
use ring::signature::{ED25519, UnparsedPublicKey};
use serde_json::{Value, json};
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::net::TcpListener;
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender, unbounded_channel};
use tokio_rustls::TlsAcceptor;
use tokio_rustls::rustls::ServerConfig;
use tokio_tungstenite::accept_async;
use tokio_tungstenite::tungstenite::Message;

/// A folder that is there in the sandbox, and a shell. `pi-env` finds the same one by itself for a command.
const ROOT: &str = if cfg!(windows) { "C:\\" } else { "/" };
const SHELL: &str = if cfg!(windows) {
    r"C:\Program Files\Git\bin\bash.exe"
} else {
    "/bin/sh"
};

const CHALLENGE: &str = "a-challenge";

pub async fn within<A>(what: &str, doing: impl Future<Output = A>) -> A {
    tokio::time::timeout(Duration::from_secs(if cfg!(windows) { 60 } else { 20 }), doing)
        .await
        .unwrap_or_else(|_| panic!("waited too long: {what}"))
}

/// What it answers TLS with, at the same port.
struct Own {
    pin: String,
    acceptor: TlsAcceptor,
}

trait Both: AsyncRead + AsyncWrite + Send + Unpin {}
impl<A: AsyncRead + AsyncWrite + Send + Unpin> Both for A {}

pub struct Loft {
    listening: TcpListener,
    own: Option<Own>,
    pub id: &'static str,
    pub pi_env: Arc<Vec<u8>>,
}

impl Loft {
    pub async fn start(id: &'static str) -> Self {
        let pi_env = std::env::var("LOFT_TEST_PI_ENV").expect("LOFT_TEST_PI_ENV is the path of a pi-env");
        let listening = TcpListener::bind("127.0.0.1:0").await.unwrap();
        Self {
            listening,
            own: None,
            id,
            pi_env: Arc::new(std::fs::read(pi_env).unwrap()),
        }
    }

    /// One that nobody has a certificate for, and that answers TLS all the same.
    pub async fn with_a_key(id: &'static str) -> Self {
        let key = KeyPair::generate().unwrap();
        let certificate = CertificateParams::default().self_signed(&key).unwrap();
        let config = ServerConfig::builder_with_provider(Arc::new(crypto()))
            .with_safe_default_protocol_versions()
            .unwrap()
            .with_no_client_auth()
            .with_single_cert(vec![certificate.der().clone()], key.serialize_der().try_into().unwrap())
            .unwrap();
        let own = Own {
            pin: BASE64.encode(digest(&SHA256, &key.subject_public_key_info()).as_ref()),
            acceptor: TlsAcceptor::from(Arc::new(config)),
        };
        Self {
            own: Some(own),
            ..Self::start(id).await
        }
    }

    pub fn pin(&self) -> &str {
        &self.own.as_ref().expect("it has a key").pin
    }

    /// The next connection, and whether it is over TLS. One that this side cannot answer is closed.
    async fn accept(&self) -> (Box<dyn Both>, bool) {
        loop {
            let (one, _) = self.listening.accept().await.unwrap();
            let mut first = [0];
            let is_tls = one.peek(&mut first).await.is_ok() && first == [0x16];
            match &self.own {
                _ if !is_tls => return (Box::new(one), false),
                Some(Own { acceptor, .. }) => {
                    if let Ok(one) = acceptor.accept(one).await {
                        return (Box::new(one), true);
                    }
                }
                None => {}
            }
        }
    }

    pub fn origin(&self) -> String {
        format!("http://{}", self.listening.local_addr().unwrap())
    }

    /// The next call of the program, after this side has said who it is.
    pub async fn answer(&self) -> Call {
        within("a call", async {
            let (one, is_tls) = self.accept().await;
            let (mut to, mut from) = accept_async(one).await.unwrap().split();
            let (say, mut said) = unbounded_channel::<Message>();
            tokio::spawn(async move {
                while let Some(word) = said.recv().await {
                    if to.send(word).await.is_err() {
                        break;
                    }
                }
                let _ = to.close().await;
            });
            let (heard, words) = unbounded_channel();
            let channels: Channels = Arc::default();
            let call = Call {
                say,
                words,
                channels: channels.clone(),
                is_tls,
                key: String::new(),
                last: 0,
                pi_env: self.pi_env.clone(),
            };
            let (say, pi_env) = (call.say.downgrade(), self.pi_env.clone());
            tokio::spawn(async move {
                while let Some(Ok(word)) = from.next().await {
                    match word {
                        Message::Text(text) => {
                            let word: Value = serde_json::from_str(&text).unwrap();
                            let Some(say) = say.upgrade() else { break };
                            if word["type"] == "need" {
                                let size = pi_env.len();
                                let file = json!({ "type": "file", "sha256": word["sha256"], "size": size });
                                let _ = say.send(Message::text(file.to_string()));
                                for some in pi_env.chunks(256 * 1024) {
                                    let _ = say.send(Message::binary([&[0; 4], some].concat()));
                                }
                            }
                            if word["type"] == "beat" {
                                let _ = say.send(Message::text(word.to_string()));
                            }
                            if word["type"] == "closed" {
                                let id = word["id"].as_u64().unwrap() as u32;
                                channels.lock().unwrap().remove(&id);
                            }
                            let _ = heard.send(word);
                        }
                        Message::Binary(all) => {
                            let id = u32::from_be_bytes(all[..4].try_into().unwrap());
                            if let Some(channel) = channels.lock().unwrap().get(&id) {
                                let _ = channel.send(all[4..].to_vec());
                            }
                        }
                        _ => {}
                    }
                }
                channels.lock().unwrap().clear();
            });
            call.say(json!({ "type": "hello", "protocol": 1, "server": self.id, "challenge": CHALLENGE }));
            call
        })
        .await
    }

    /// What is signed over a call.
    fn text(&self, call: &Call) -> String {
        let origin = match &self.own {
            Some(Own { pin, .. }) if call.is_tls => format!("{}\n{pin}", self.origin()),
            _ => self.origin(),
        };
        format!("loft-link 1\n{origin}\n{}\n{CHALLENGE}", self.id)
    }

    /// The next key, as a hello or a word has it, if both keys have signed for it.
    pub fn next_key(&self, call: &Call, told: &Value) -> String {
        let key = told["key"].as_str().unwrap();
        let text = format!("{}\n{key}", self.text(call));
        assert!(is_signed(&told["key"], &told["signature"], &text));
        assert!(is_signed(&json!(call.key), &told["former"], &text));
        key.into()
    }

    /// The next call, after the program has proved by its key who it is.
    pub async fn call(&self) -> Call {
        let mut call = self.answer().await;
        let hello = call.word("hello").await;
        call.key = hello["key"].as_str().unwrap().into();
        assert!(is_signed(&hello["key"], &hello["signature"], &self.text(&call)));
        call
    }

    /// The next call, let in.
    pub async fn welcome(&self) -> Call {
        let mut call = self.call().await;
        call.say(json!({ "type": "welcome" }));
        call.word("state").await;
        call
    }
}

fn is_signed(key: &Value, signature: &Value, text: &str) -> bool {
    let of = |value: &Value| BASE64.decode(value.as_str().unwrap().as_bytes()).unwrap();
    UnparsedPublicKey::new(&ED25519, of(key))
        .verify(text.as_bytes(), &of(signature))
        .is_ok()
}

type Channels = Arc<Mutex<HashMap<u32, UnboundedSender<Vec<u8>>>>>;

/// Dropping it ends the connection.
pub struct Call {
    say: UnboundedSender<Message>,
    words: UnboundedReceiver<Value>,
    channels: Channels,
    pub is_tls: bool,
    /// By which the program has said who it is.
    pub key: String,
    last: u32,
    pi_env: Arc<Vec<u8>>,
}

impl Call {
    pub fn say(&self, word: Value) {
        self.say.send(Message::text(word.to_string())).unwrap();
    }

    /// The next word of a kind. Those before it are passed over.
    pub async fn word(&mut self, kind: &str) -> Value {
        self.word_where(kind, |_| true).await
    }

    pub async fn word_where(&mut self, kind: &str, is_right: impl Fn(&Value) -> bool) -> Value {
        within(&format!("the word {kind}"), async {
            loop {
                let word = self.words.recv().await.expect("the program ended the connection");
                if word["type"] == kind && is_right(&word) {
                    return word;
                }
            }
        })
        .await
    }

    pub async fn hangs_up_without_a_word(&mut self) {
        assert_eq!(within("the end of the connection", self.words.recv()).await, None);
    }

    pub async fn is_over(&mut self) {
        within("the end of the connection", async {
            while self.words.recv().await.is_some() {}
        })
        .await;
    }

    fn channel(&mut self) -> (u32, UnboundedReceiver<Vec<u8>>) {
        self.last += 1;
        let (send, bytes) = unbounded_channel();
        self.channels.lock().unwrap().insert(self.last, send);
        (self.last, bytes)
    }

    /// Asks for a pi-env, and hears why there is none.
    pub async fn refused(&mut self, program: &str) -> Value {
        let (id, _) = self.channel();
        self.say(json!({ "type": "open", "id": id, "token": "abc", "program": program }));
        self.word("closed").await
    }

    /// Asks for a port in the sandbox, and hears why there is none.
    pub async fn reach(&mut self, port: u16) -> Result<Port, Value> {
        let (id, bytes) = self.channel();
        self.say(json!({ "type": "port", "id": id, "port": port }));
        let is_it = |word: &Value| word["id"] == id && (word["type"] == "opened" || word["type"] == "closed");
        let answer = within("the port", async {
            loop {
                let word = self.words.recv().await.expect("the program ended the connection");
                if is_it(&word) {
                    return word;
                }
            }
        })
        .await;
        if answer["type"] == "closed" {
            return Err(answer["reason"].clone());
        }
        let say = self.say.clone();
        Ok(Port { id, say, bytes })
    }

    pub fn program(&self) -> String {
        HEXLOWER.encode(digest(&SHA256, &self.pi_env).as_ref())
    }

    pub async fn open(&mut self) -> PiEnv {
        self.open_as(json!({})).await
    }

    /// One that only reads, and has what was given while commands ran.
    #[cfg(unix)]
    pub async fn open_beside(&mut self) -> PiEnv {
        self.open_as(json!({ "beside": true })).await
    }

    async fn open_as(&mut self, mut word: Value) -> PiEnv {
        let (id, mut bytes) = self.channel();
        word["type"] = "open".into();
        word["id"] = id.into();
        word["token"] = "abc".into();
        word["program"] = self.program().into();
        self.say(word);
        let mut got = Vec::new();
        within("pi-env", async {
            while !got.ends_with(b"PI-ENV abc\n") {
                match bytes.recv().await {
                    Some(some) => got.extend(some),
                    None => panic!("the connection ended"),
                }
            }
        })
        .await;
        let mut env = PiEnv {
            id,
            say: self.say.clone(),
            bytes,
            got: Vec::new(),
            last: 0,
        };
        env.ask("hello", json!({ "protocol": 1 }), b"").await.unwrap();
        env
    }
}

pub struct Port {
    pub id: u32,
    say: UnboundedSender<Message>,
    bytes: UnboundedReceiver<Vec<u8>>,
}

impl Port {
    pub fn send(&self, bytes: &[u8]) {
        let all = [&self.id.to_be_bytes(), bytes].concat();
        self.say.send(Message::binary(all)).unwrap();
    }

    /// So many bytes, or more if they came at once.
    pub async fn read(&mut self, size: usize) -> Vec<u8> {
        let mut got = Vec::new();
        within("the bytes of a port", async {
            while got.len() < size {
                got.extend(self.bytes.recv().await.expect("the port was closed"));
            }
        })
        .await;
        got
    }

    /// What has come already.
    pub fn rest(&mut self) -> Vec<u8> {
        let mut got = Vec::new();
        while let Ok(some) = self.bytes.try_recv() {
            got.extend(some);
        }
        got
    }
}

/// Two kinds of its frames.
const REQUEST: u8 = 1;
const CANCEL: u8 = 5;

/// pi-env hands on what a program printed for 100 ms after its end, which is too short on a busy computer. So a line says
/// when it is over, and stays until that was heard.
const HEARD: &str = "THAT-IS-ALL";

/// As little of pi-env's client as the tests need: one request at a time.
pub struct PiEnv {
    id: u32,
    say: UnboundedSender<Message>,
    bytes: UnboundedReceiver<Vec<u8>>,
    got: Vec<u8>,
    last: u32,
}

pub struct Kept {
    pub id: String,
    pub output: String,
}

impl PiEnv {
    fn request(&mut self, op: &str, mut rest: Value, payload: &[u8]) -> u32 {
        self.last += 1;
        rest["op"] = op.into();
        self.send(REQUEST, self.last, &rest, payload);
        self.last
    }

    fn send(&self, kind: u8, id: u32, json: &Value, payload: &[u8]) {
        let json = json.to_string();
        let mut all = self.id.to_be_bytes().to_vec();
        all.extend((9 + json.len() as u32 + payload.len() as u32).to_be_bytes());
        all.push(kind);
        all.extend(id.to_be_bytes());
        all.extend((json.len() as u32).to_be_bytes());
        all.extend(json.as_bytes());
        all.extend(payload);
        self.say.send(Message::binary(all)).unwrap();
    }

    /// The next frame: its kind, its request, and what is in it. Nothing if the connection ended.
    async fn frame(&mut self) -> Option<(u8, u32, Value, Vec<u8>)> {
        loop {
            if let Some((length, rest)) = self.got.split_first_chunk::<4>()
                && let Some((frame, rest)) = rest.split_at_checked(u32::from_be_bytes(*length) as usize)
            {
                let number = |at: usize| u32::from_be_bytes(frame[at..at + 4].try_into().unwrap());
                let (json, payload) = frame[9..].split_at(number(5) as usize);
                let json = serde_json::from_slice(json).unwrap_or_default();
                let found = (frame[0], number(1), json, payload.to_vec());
                self.got = rest.to_vec();
                return Some(found);
            }
            let some = within("pi-env's answer", self.bytes.recv()).await?;
            self.got.extend(some);
        }
    }

    /// The result of a request, or its error, and what it put out until then.
    pub async fn ask(&mut self, op: &str, rest: Value, payload: &[u8]) -> Result<(Value, String), Value> {
        let id = self.request(op, rest, payload);
        let mut output = Vec::new();
        loop {
            match self.frame().await.expect("pi-env ended") {
                (2, of, json, _) if of == id => return Ok((json, String::from_utf8_lossy(&output).into_owned())),
                (3, of, json, _) if of == id => return Err(json),
                (4, of, _, more) if of == id => output.extend(more),
                _ => {}
            }
        }
    }

    /// Runs a line of a shell, and answers with what it put out.
    pub async fn run(&mut self, line: &str) -> String {
        let command = format!("{{ {line}; }} 2>&1; echo {HEARD}; sleep 10");
        let rest = json!({ "command": command, "cwd": ROOT, "env": {}, "inheritEnv": true, "timeoutMs": 15000 });
        let id = self.request("exec", rest, b"");
        let mut output = Vec::new();
        loop {
            match self.frame().await.expect("pi-env ended") {
                (4, of, _, more) if of == id => output.extend(more),
                (2, of, ..) if of == id => panic!("{line}: {}", String::from_utf8_lossy(&output)),
                (3, of, error, _) if of == id => panic!("{line}: {error}"),
                _ => {}
            }
            let said = String::from_utf8_lossy(&output);
            if let Some(whole) = said.strip_suffix(&format!("{HEARD}\n")) {
                self.send(CANCEL, id, &json!({}), b"");
                return whole.to_owned();
            }
        }
    }

    pub async fn write(&mut self, path: &std::path::Path, text: &str) -> Result<(), String> {
        let done = self
            .ask("write", json!({ "path": path, "append": false }), text.as_bytes())
            .await;
        done.map(|_| ()).map_err(|error| error["code"].as_str().unwrap().into())
    }

    /// Starts a line of a shell in a terminal that goes on without a connection.
    pub async fn keep(&mut self, line: &str) -> Kept {
        let rest = json!({
            "argv": [SHELL, "-c", line], "cwd": ROOT, "env": { "TERM": "xterm" }, "inheritEnv": true,
            "cols": 80, "rows": 24, "keep": { "scope": "tests" },
        });
        let id = self.request("pty", rest, b"");
        loop {
            match self.frame().await.expect("pi-env ended") {
                (4, of, json, _) if of == id && json["kind"] == "started" => {
                    return Kept {
                        id: json["kept"].as_str().unwrap_or_else(|| panic!("{json}")).into(),
                        output: String::new(),
                    };
                }
                (3, of, json, _) if of == id => panic!("{json}"),
                _ => {}
            }
        }
    }

    /// Follows it from where it was left, until that is in its output. It has to stay until then, as a line does.
    pub async fn follow(&mut self, kept: &mut Kept, until: &str) {
        let id = self.request(
            "ptyAttach",
            json!({ "scope": "tests", "id": kept.id, "from": kept.output.len() }),
            b"",
        );
        loop {
            match self.frame().await.expect("pi-env ended") {
                (4, of, json, more) if of == id && json["kind"] == "output" => {
                    kept.output.push_str(std::str::from_utf8(&more).unwrap());
                    if kept.output.contains(until) {
                        return;
                    }
                }
                (2, of, ..) if of == id => panic!("it ended: {}", kept.output),
                (3, of, json, _) if of == id => panic!("{json}"),
                _ => {}
            }
        }
    }

    pub async fn has_ended(&mut self) {
        while self.frame().await.is_some() {}
    }
}
