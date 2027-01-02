//! Encrypts the parts of an archive as Loft does: a nonce, and what comes of AES-256-GCM, for one name each.

use data_encoding::HEXLOWER;
use loft_resident::problem::{Problem, Result};
use ring::aead::{AES_256_GCM, Aad, LessSafeKey, MAX_TAG_LEN, NONCE_LEN, Nonce, UnboundKey};
use ring::digest::{SHA256, digest};
use ring::rand::{SecureRandom, SystemRandom};

pub const KEY_SIZE: usize = 32;
/// How much larger a part gets.
pub const SEAL_SIZE: usize = NONCE_LEN + MAX_TAG_LEN;

/// The key of one archive, which is good for nothing else, and how the names of its parts begin.
pub struct Sealing {
    key: LessSafeKey,
    place: String,
}

impl Sealing {
    pub fn new(key: &[u8], place: &[u8]) -> Result<Self> {
        let key = UnboundKey::new(&AES_256_GCM, key).map_err(|_| Problem::said("Loft sent no key"))?;
        let place = String::from_utf8(place.to_vec()).map_err(|error| Problem::said(error.to_string()))?;
        Ok(Self {
            key: LessSafeKey::new(key),
            place,
        })
    }

    fn named(&self, number: u32) -> Aad<Vec<u8>> {
        Aad::from(format!("{}{number}", self.place).into_bytes())
    }

    pub fn seal(&self, number: u32, part: &[u8]) -> Result<Vec<u8>> {
        let failed = |_| Problem::said("A part of the archive couldn't be encrypted");
        let mut nonce = [0; NONCE_LEN];
        SystemRandom::new().fill(&mut nonce).map_err(failed)?;
        let mut sealed = Vec::with_capacity(part.len() + SEAL_SIZE);
        sealed.extend(nonce);
        sealed.extend(part);
        let tag = self
            .key
            .seal_in_place_separate_tag(
                Nonce::assume_unique_for_key(nonce),
                self.named(number),
                &mut sealed[NONCE_LEN..],
            )
            .map_err(failed)?;
        sealed.extend(tag.as_ref());
        Ok(sealed)
    }

    /// Nothing if it isn't the part of this number, as it was.
    pub fn open(&self, number: u32, mut sealed: Vec<u8>) -> Option<Vec<u8>> {
        let (nonce, rest) = sealed.split_at_mut_checked(NONCE_LEN)?;
        let nonce = Nonce::try_assume_unique_for_key(nonce).ok()?;
        let size = self.key.open_in_place(nonce, self.named(number), rest).ok()?.len();
        sealed.truncate(NONCE_LEN + size);
        sealed.drain(..NONCE_LEN);
        Some(sealed)
    }
}

pub fn sha256(bytes: &[u8]) -> String {
    HEXLOWER.encode(digest(&SHA256, bytes).as_ref())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opens_a_part_only_as_what_it_was() {
        let sealing = |key: u8, place: &str| Sealing::new(&[key; KEY_SIZE], place.as_bytes()).unwrap();
        let own = sealing(1, "machines/a/b/0-");
        let sealed = own.seal(3, b"precious").unwrap();
        assert_eq!(sealed.len(), 8 + SEAL_SIZE);
        assert_eq!(own.open(3, sealed.clone()), Some(b"precious".to_vec()));
        assert_ne!(own.seal(3, b"precious").unwrap(), sealed);

        assert_eq!(own.open(4, sealed.clone()), None);
        assert_eq!(sealing(1, "machines/a/b/1-").open(3, sealed.clone()), None);
        assert_eq!(sealing(2, "machines/a/b/0-").open(3, sealed.clone()), None);
        assert_eq!(own.open(3, sealed[..sealed.len() - 1].to_vec()), None);
        assert_eq!(own.open(3, vec![0; 5]), None);
    }

    #[test]
    fn opens_what_loft_has_sealed() {
        let sealed = HEXLOWER
            .decode(b"09090909090909090909090957f7e1f7d79fb4122f480d1aecf90e48f6ea376405995f84")
            .unwrap();
        let sealing = Sealing::new(&[7; KEY_SIZE], b"machines/a/b/0-").unwrap();
        assert_eq!(sealing.open(12, sealed), Some(b"precious".to_vec()));
    }
}
