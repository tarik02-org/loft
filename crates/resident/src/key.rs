//! The pair of keys by which Loft knows a program on a computer, and the code by which a person does.

use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use data_encoding::{BASE32_NOPAD, BASE64};
use ring::digest::{SHA256, digest};
use ring::rand::{SecureRandom, SystemRandom};
use ring::signature::{Ed25519KeyPair, KeyPair};

use crate::files::{replace, write_private};
use crate::problem::{Problem, Result};

pub struct Key(Ed25519KeyPair);

impl Key {
    pub fn from_seed(seed: &[u8]) -> Result<Self> {
        Ed25519KeyPair::from_seed_unchecked(seed)
            .map(Self)
            .map_err(|_| Problem::said("This computer's key is damaged"))
    }

    /// The one that is there, or a new one.
    pub fn of(file: &Path) -> Result<Self> {
        match std::fs::read(file) {
            Ok(seed) => Self::from_seed(&seed),
            Err(error) if error.kind() == ErrorKind::NotFound => {
                let mut seed = [0u8; 32];
                SystemRandom::new()
                    .fill(&mut seed)
                    .map_err(|_| Problem::said("This computer couldn't provide random numbers"))?;
                write_private(file, &seed, 0o600)?;
                Self::from_seed(&seed)
            }
            Err(error) => Err(Problem::at(file, error)),
        }
    }

    pub fn public(&self) -> String {
        BASE64.encode(self.0.public_key().as_ref())
    }

    fn sign(&self, text: &str) -> String {
        BASE64.encode(self.0.sign(text.as_bytes()).as_ref())
    }
}

/// So long a key is used, before the program makes the next one by itself.
const LASTS: Duration = Duration::from_secs(90 * 24 * 60 * 60);

/// The key by which Loft knows a program, and the next one for as long as Loft has not said that it has it.
pub struct Keys {
    file: PathBuf,
    now: Key,
    since: SystemTime,
    next: Option<Key>,
}

/// The answer to a challenge, by which a server knows that this is no one else.
#[derive(Debug, PartialEq)]
pub struct Answer {
    pub signature: String,
    pub next: Option<Next>,
}

/// The next key. Both have signed the same, with the next one in it.
#[derive(Debug, PartialEq)]
pub struct Next {
    pub key: String,
    pub signature: String,
    /// By the one that is used now.
    pub former: String,
}

impl Keys {
    pub fn of(file: &Path) -> Result<Self> {
        let now = Key::of(file)?;
        let next = next_to(file);
        Ok(Self {
            now,
            since: std::fs::metadata(file)?.modified()?,
            next: if next.exists() { Some(Key::of(&next)?) } else { None },
            file: file.into(),
        })
    }

    pub fn public(&self) -> String {
        self.now.public()
    }

    /// Whether it is time for the next one, and none is on its way.
    pub fn is_due(&self) -> bool {
        self.next.is_none() && self.since.elapsed().is_ok_and(|age| age > LASTS)
    }

    /// There is a next one from here on. It is kept before anybody is told of it.
    pub fn make_next(&mut self) -> Result<()> {
        if self.next.is_none() {
            self.next = Some(Key::of(&next_to(&self.file))?);
        }
        Ok(())
    }

    /// `who` is the program with the version of its protocol: `loft-link 1`. The origin is part of what is signed: a server
    /// that passes the challenge of another one on gets nothing that the other one takes.
    pub fn answer(&self, who: &str, origin: &str, server: &str, challenge: &str) -> Answer {
        let text = format!("{who}\n{origin}\n{server}\n{challenge}");
        let next = self.next.as_ref().map(|next| {
            // Or somebody on the way could put in one of their own.
            let (key, text) = (next.public(), format!("{text}\n{}", next.public()));
            Next {
                key,
                signature: next.sign(&text),
                former: self.now.sign(&text),
            }
        });
        Answer {
            // The same with a next key and without: a Loft that knows nothing of those goes by this alone.
            signature: self.now.sign(&text),
            next,
        }
    }

    /// Loft knows this program by the next key now, and by the one before no more.
    pub fn taken(&mut self, public: &str) -> Result<()> {
        if let Some(next) = self.next.take_if(|next| next.public() == public) {
            replace(&next_to(&self.file), &self.file).map_err(|error| Problem::at(&self.file, error))?;
            (self.now, self.since) = (next, SystemTime::now());
        }
        Ok(())
    }
}

/// Where the next key is, beside the one that is used.
pub fn next_to(file: &Path) -> PathBuf {
    file.with_extension("next")
}

/// What a person compares on both sides before they allow a program. Both work it out from the key that arrived, so it only
/// is the same if nobody stands between them.
pub fn code(program: &str, key: &str, server: &str, challenge: &str) -> String {
    let digest = digest(
        &SHA256,
        format!("{program} code\n{key}\n{server}\n{challenge}").as_bytes(),
    );
    let letters = BASE32_NOPAD.encode(&digest.as_ref()[..5]);
    format!("{}-{}", &letters[..4], &letters[4..])
}

#[cfg(test)]
mod tests {
    use super::*;

    const ASKED: [&str; 4] = ["loft-link 1", "https://loft.example.com", "server", "challenge"];

    fn answer(keys: &Keys) -> Answer {
        let [who, origin, server, challenge] = ASKED;
        keys.answer(who, origin, server, challenge)
    }

    #[test]
    fn has_two_keys_until_loft_has_the_next_one_also_after_a_restart() {
        let folder = tempfile::tempdir().unwrap();
        let file = folder.path().join("key");
        let mut keys = Keys::of(&file).unwrap();
        let first = keys.public();
        let before = answer(&keys);
        assert_eq!(before.next, None);

        keys.make_next().unwrap();
        let told = answer(&keys);
        let next = told.next.as_ref().unwrap().key.clone();
        assert_ne!(next, first);
        assert_eq!(told.signature, before.signature);
        // Whatever was lost on the way, it says the same again.
        let mut again = Keys::of(&file).unwrap();
        again.make_next().unwrap();
        assert_eq!((again.public(), answer(&again)), (first.clone(), told));

        again.taken("of another one").unwrap();
        assert_eq!(again.public(), first);
        again.taken(&next).unwrap();
        for keys in [&again, &Keys::of(&file).unwrap()] {
            assert_eq!((keys.public(), answer(keys).next), (next.clone(), None));
        }
    }

    #[test]
    fn wants_the_next_one_after_ninety_days_and_only_once() {
        let folder = tempfile::tempdir().unwrap();
        let file = folder.path().join("key");
        let is_due_after = |days: u64| {
            drop(Keys::of(&file).unwrap());
            let then = SystemTime::now() - Duration::from_secs(days * 24 * 60 * 60);
            let open = std::fs::File::options().write(true).open(&file).unwrap();
            open.set_modified(then).unwrap();
            Keys::of(&file).unwrap().is_due()
        };
        assert_eq!(
            [is_due_after(0), is_due_after(89), is_due_after(91)],
            [false, false, true]
        );
        let mut keys = Keys::of(&file).unwrap();
        keys.make_next().unwrap();
        assert!(!keys.is_due());
    }
}
