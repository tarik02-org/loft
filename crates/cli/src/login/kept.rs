//! Who is signed in here. The tokens are where the system keeps secrets, or in a file that only its owner can read.

use std::io::ErrorKind;

#[cfg(target_os = "macos")]
use apple_native_keyring_store::keychain::Store;
use keyring_core::Entry;
use loft_resident::files::{gone, private_folder, write_private};
use loft_resident::loft::Loft;
use loft_resident::problem::{Problem, Result};
use serde::{Deserialize, Serialize};
#[cfg(windows)]
use windows_native_keyring_store::Store;
#[cfg(target_os = "linux")]
use zbus_secret_service_keyring_store::Store;

use crate::program::Program;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tokens {
    pub access: String,
    /// It gets the next ones, once.
    pub refresh: String,
    /// In seconds since 1970.
    pub until: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Login {
    /// As people open it: `https://loft.example.com`.
    pub address: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pin: Option<String>,
    /// What this program is to that Loft.
    pub client: String,
    /// The name of its access there.
    pub name: String,
    /// Only where the system does not keep them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    tokens: Option<Tokens>,
}

impl Login {
    pub fn new(Loft { address, pin }: Loft, client: String, name: String) -> Self {
        Self {
            address,
            pin,
            client,
            name,
            tokens: None,
        }
    }

    pub fn read(program: &Program) -> Result<Option<Self>> {
        let file = program.login();
        match std::fs::read(&file) {
            Ok(text) => serde_json::from_slice(&text)
                .map(Some)
                .map_err(|error| Problem::at(&file, error)),
            // An agent that starts this program may not look there. Nobody is signed in who could be it.
            Err(error) if [ErrorKind::NotFound, ErrorKind::PermissionDenied].contains(&error.kind()) => Ok(None),
            Err(error) => Err(Problem::at(&file, error)),
        }
    }

    pub fn loft(&self) -> Loft {
        Loft {
            address: self.address.clone(),
            pin: self.pin.clone(),
        }
    }

    pub fn is_in_file(&self) -> bool {
        self.tokens.is_some()
    }

    /// Another folder is another program, whose sign-in is its own.
    fn entry(&self, program: &Program) -> keyring_core::Result<Entry> {
        if keyring_core::get_default_store().is_none() {
            keyring_core::set_default_store(Store::new()?);
        }
        let user = if program.is_usual() {
            self.address.clone()
        } else {
            format!("{} ({})", self.address, program.root().display())
        };
        Entry::new("loft", &user)
    }

    pub fn tokens(&self, program: &Program) -> Result<Tokens> {
        if let Some(tokens) = &self.tokens {
            return Ok(tokens.clone());
        }
        let text = self
            .entry(program)
            .and_then(|entry| entry.get_password())
            .map_err(|error| {
                Problem::said(format!(
                    "Couldn't read your sign-in from this system's keychain: {error}"
                ))
            })?;
        Ok(serde_json::from_str(&text)?)
    }

    /// Together with who it is. The file stays the place once the system has not taken them.
    pub fn keep(&mut self, program: &Program, tokens: Tokens) -> Result<()> {
        let text = serde_json::to_string(&tokens)?;
        let is_kept = !self.is_in_file() && self.entry(program).and_then(|entry| entry.set_password(&text)).is_ok();
        self.tokens = (!is_kept).then_some(tokens);
        private_folder(program.root()).map_err(|error| Problem::at(program.root(), error))?;
        write_private(&program.login(), &serde_json::to_vec_pretty(self)?, 0o600)
    }

    pub fn forget(&self, program: &Program) -> Result<()> {
        if !self.is_in_file() {
            // What cannot be read any more cannot be used either.
            let _ = self.entry(program).and_then(|entry| entry.delete_credential());
        }
        let file = program.login();
        gone(std::fs::remove_file(&file)).map_err(|error| Problem::at(&file, error))
    }
}
