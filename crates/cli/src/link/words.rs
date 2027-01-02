//! What the program and Loft's server say to each other over a WebSocket: words as JSON, and bytes of a channel in
//! binary messages, with the number of the channel in four bytes before them. `protocol/` has examples of all words,
//! which the tests of both sides read.

use std::path::PathBuf;

use loft_resident::key::{Answer, Keys, Next};
use loft_resident::vitals::Vitals;
use serde::{Deserialize, Serialize};

use crate::link::config::{By, Config, Rules, Ticket};
use crate::link::system;
use crate::program::VERSION;

pub const PROTOCOL: u32 = 1;

/// The channel by which the server hands a file over.
pub const FILE: u32 = 0;

/// Of a port, so many bytes may be on the way before the other side has said that it took them. Whoever does not read
/// would else fill the memory, or hold up all other channels.
pub const WINDOW: u32 = 256 * 1024;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum ServerWord {
    /// The answer to a beat.
    Beat,
    /// The first word. The challenge is to be signed, so that nobody else can say that they are this computer.
    Hello {
        protocol: u32,
        server: String,
        challenge: String,
    },
    /// Nobody has allowed this computer yet. The person compares the codes on both sides.
    Pair,
    Welcome,
    /// Wants this computer to have another key, as somebody has asked for it.
    NewKey,
    /// Loft knows this computer by this key now, and by the one before no more.
    KeyTaken {
        key: String,
    },
    /// The hash of the key by which this Loft answers TLS at the same port. It is called so from then on.
    Pin {
        pin: String,
    },
    Refused {
        reason: Refusal,
    },
    /// Somebody wants a pi-env of their own. `program` is the SHA-256 of the one to start.
    Open {
        id: u32,
        token: String,
        program: String,
        /// Not in the sandbox, but in one beside it that only reads and has the tickets that wait too.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        beside: bool,
    },
    /// No conversation needs this ticket any more.
    GiveBack {
        path: PathBuf,
    },
    Close {
        id: u32,
    },
    /// Somebody wants to reach what listens on this port in the sandbox. No byte is sent before it is `Opened`.
    Port {
        id: u32,
        port: u16,
    },
    /// Somebody wants to reach this host and port from here, as what runs in the sandbox may. It goes on as a `Port` does.
    Reach {
        id: u32,
        host: String,
        port: u16,
    },
    /// Of a port: that was all from this side, and the other one may go on. After both have said so, the channel is over.
    Ended {
        id: u32,
    },
    /// Of a port: so many bytes were handed on, and as many may be sent again.
    Taken {
        id: u32,
        bytes: u32,
    },
    /// Somebody wants this computer to have the program with this hash, which is signed with a key of Loft.
    Update {
        sha256: String,
        signature: String,
    },
    /// Somebody wants to know how this computer does. It is `Measured` then.
    Measure,
    /// The file that was asked for comes next, in the channel for files.
    File {
        sha256: String,
        size: u64,
    },
    /// Another server takes over: call once more, and keep this connection until it is closed.
    Another,
    Pause,
    Resume,
    Stop,
    Remove,
    /// What runs here now, for who asks at the computer.
    Running {
        commands: Vec<Running>,
    },
    /// A newer server may say more. What is not known is passed over.
    #[serde(other)]
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Refusal {
    Denied,
    Removed,
    /// This program is too old for the server.
    Outdated,
    #[serde(other)]
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Running {
    pub command: String,
    pub thread: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NextKey {
    pub key: String,
    pub signature: String,
    /// What the key of now has signed.
    pub former: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum ProgramWord {
    Hello {
        protocol: u32,
        version: String,
        system: String,
        arch: String,
        name: String,
        key: String,
        signature: String,
        /// The key that Loft was told of and has not said to have.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        next: Option<NextKey>,
        /// By it Loft knows that this is the computer that a person is just adding, and asks them nothing more.
        #[serde(skip_serializing_if = "Option::is_none")]
        invitation: Option<String>,
        /// Whether it can reach ports. A server would wait for ever for a word that is only passed over.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        ports: bool,
        /// Whether it can reach other hosts from here.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        reaches: bool,
        /// What stands before a command that is to leave nothing. None where there can be none.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        traceless: Option<Vec<String>>,
        /// Whether it can say how the computer does.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        vitals: bool,
        /// Whether Loft can have a newer program take the place of this one. One that says nothing of it knows no `update`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        updates: Option<bool>,
        /// Why the last program that Loft sent did not come up, so that this one runs again.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        not_updated: Option<String>,
        /// What the person means by `~`. What runs in the sandbox has another home.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        home: Option<String>,
    },
    /// Why the program that Loft sent did not take the place of this one.
    NotUpdated {
        reason: String,
    },
    /// By this key it is to be known from now on.
    NextKey(NextKey),
    /// The pi-env that the server names is not here.
    Need {
        sha256: String,
    },
    Closed {
        id: u32,
        #[serde(skip_serializing_if = "Option::is_none")]
        reason: Option<Closed>,
    },
    /// The port that was asked for is reached.
    Opened {
        id: u32,
    },
    /// As the server says it, too.
    Ended {
        id: u32,
    },
    Taken {
        id: u32,
        bytes: u32,
    },
    Measured {
        vitals: Vitals,
    },
    /// Said after the welcome, and each time that something of it changes. The server shows it and decides nothing by it.
    State {
        /// Loft ends only a pause of its own.
        #[serde(skip_serializing_if = "Option::is_none")]
        paused: Option<By>,
        #[serde(skip_serializing_if = "Option::is_none")]
        trouble: Option<String>,
        rules: Rules,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        tickets: Vec<Ticket>,
    },
    /// Every few seconds, so that both know that the other one is there. The pings of WebSocket do not do: whoever takes
    /// one with a library never hears of it.
    Beat,
    /// The person at the computer has ended it, and the key is gone.
    Removed,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Closed {
    Paused,
    Trouble,
    /// Nothing listens on that port, or the host is not to be found.
    Nobody,
    /// The person does not want it, or it is the way out of the sandbox.
    Forbidden,
}

/// What Loft has asked as it was called, for all that is signed over this connection.
pub struct Asked {
    /// `Loft::signed`.
    pub origin: String,
    pub server: String,
    pub challenge: String,
}

impl Asked {
    fn answered(&self, keys: &Keys) -> Answer {
        let who = format!("loft-link {PROTOCOL}");
        keys.answer(&who, &self.origin, &self.server, &self.challenge)
    }
}

/// What this program can do here, beside what each of its version can.
pub struct Able {
    pub traceless: Option<Vec<String>>,
    pub updates: bool,
    pub not_updated: Option<String>,
}

pub fn hello(keys: &Keys, asked: &Asked, config: &Config, able: Able) -> ProgramWord {
    ProgramWord::Hello {
        protocol: PROTOCOL,
        version: VERSION.into(),
        system: std::env::consts::OS.into(),
        arch: std::env::consts::ARCH.into(),
        name: config.name.clone(),
        key: keys.public(),
        signature: asked.answered(keys).signature,
        next: next_key(keys, asked),
        invitation: config.invitation.clone(),
        ports: system::PORTS,
        reaches: true,
        traceless: able.traceless,
        vitals: true,
        updates: Some(able.updates),
        not_updated: able.not_updated,
        home: std::env::home_dir().and_then(|home| home.into_os_string().into_string().ok()),
    }
}

/// Nothing if there is no next one.
pub fn next_key(keys: &Keys, asked: &Asked) -> Option<NextKey> {
    let told = |Next { key, signature, former }| NextKey { key, signature, former };
    asked.answered(keys).next.map(told)
}

pub fn framed(id: u32, bytes: &[u8]) -> Vec<u8> {
    let mut all = Vec::with_capacity(4 + bytes.len());
    all.extend_from_slice(&id.to_be_bytes());
    all.extend_from_slice(bytes);
    all
}

pub fn unframed(all: &[u8]) -> Option<(u32, &[u8])> {
    let (id, bytes) = all.split_first_chunk::<4>()?;
    Some((u32::from_be_bytes(*id), bytes))
}

#[cfg(test)]
mod tests {
    use data_encoding::BASE64;
    use loft_resident::key::{code, next_to};
    use loft_resident::loft::Loft;

    use super::*;

    fn examples(text: &str) -> Vec<serde_json::Value> {
        serde_json::from_str(text).unwrap()
    }

    #[test]
    fn reads_all_that_a_server_says_and_passes_over_what_is_new() {
        let all = examples(include_str!("../../protocol/server.json"));
        for one in &all {
            let word: ServerWord = serde_json::from_value(one.clone()).unwrap();
            assert_ne!(word, ServerWord::Unknown, "{one}");
            assert_eq!(&serde_json::to_value(&word).unwrap(), one);
        }
        let new: ServerWord = serde_json::from_str(r#"{"type":"greet","warmly":true}"#).unwrap();
        assert_eq!(new, ServerWord::Unknown);
    }

    #[test]
    fn says_what_the_examples_say() {
        for one in examples(include_str!("../../protocol/program.json")) {
            let word: ProgramWord = serde_json::from_value(one.clone()).unwrap();
            assert_eq!(serde_json::to_value(&word).unwrap(), one);
        }
    }

    #[test]
    fn signs_and_names_a_code_as_the_other_side_does() {
        let example: serde_json::Value = serde_json::from_str(include_str!("../../protocol/pairing.json")).unwrap();
        let of = |name: &str| example[name].as_str().unwrap();
        let folder = tempfile::tempdir().unwrap();
        let file = folder.path().join("key");
        let seed = |name: &str| BASE64.decode(of(name).as_bytes()).unwrap();
        std::fs::write(&file, seed("seed")).unwrap();
        let signed = |pin: Option<&str>| {
            let loft = Loft {
                address: of("origin").into(),
                pin: pin.map(Into::into),
            };
            let asked = Asked {
                origin: loft.signed(),
                server: of("server").into(),
                challenge: of("challenge").into(),
            };
            let keys = Keys::of(&file).unwrap();
            assert_eq!(keys.public(), of("key"));
            asked.answered(&keys)
        };
        assert_eq!(signed(None).signature, of("signature"));
        assert_eq!(signed(Some(of("pin"))).signature, of("pinned"));
        std::fs::write(next_to(&file), seed("nextSeed")).unwrap();
        let both = signed(None);
        // The same with a next key: a Loft that knows nothing of those goes by this alone.
        assert_eq!(both.signature, of("signature"));
        let Next { key, signature, former } = both.next.unwrap();
        assert_eq!(
            [&key, &signature, &former],
            [of("nextKey"), of("nextSignature"), of("former")]
        );
        assert_eq!(code("loft-link", of("key"), of("server"), of("challenge")), of("code"));
    }

    #[test]
    fn puts_the_number_of_a_channel_before_its_bytes() {
        assert_eq!(framed(258, b"ab"), [0, 0, 1, 2, b'a', b'b']);
        assert_eq!(unframed(&[0, 0, 1, 2, b'a']), Some((258, &b"a"[..])));
        assert_eq!(unframed(&[0, 0, 1]), None);
    }
}
