//! Writes parts of an archive into the storage of Loft, and reads them, each by an address for only that.
//!
//! These addresses are secrets. So nothing of an error gets out but what kind it is of.

use std::collections::HashMap;
use std::sync::OnceLock;
use std::time::Duration;

use bytes::Bytes;
use loft_resident::loft::crypto;
use loft_resident::problem::Result;
use reqwest::redirect::Policy;
use reqwest::{Client, Method, RequestBuilder, Response};
use ring::digest::{Context, Digest, SHA256, digest};
use serde::Deserialize;
use tokio::runtime::{Builder, Runtime};

/// Where nothing leads to the storage, this is soon known.
const CONNECTING: Duration = Duration::from_secs(5);
/// For one part to go one way. An address lasts longer than both ways together.
const LONGEST: Duration = Duration::from_secs(60);

#[derive(Deserialize)]
pub struct Address {
    url: String,
    headers: HashMap<String, String>,
}

/// Why a part didn't get there or back.
#[derive(Debug, PartialEq, Clone, Copy)]
pub enum Missed {
    NoConnection,
    TooSlow,
    Refused(u16),
    OtherBytes,
}

impl Missed {
    /// In the three bytes that Loft is told of it.
    pub fn told(self) -> Vec<u8> {
        let (kind, status) = match self {
            Self::NoConnection => (0, 0),
            Self::TooSlow => (1, 0),
            Self::Refused(status) => (2, status),
            Self::OtherBytes => (3, 0),
        };
        let [high, low] = status.to_be_bytes();
        vec![kind, high, low]
    }
}

impl From<reqwest::Error> for Missed {
    fn from(error: reqwest::Error) -> Self {
        // A connection that took too long is none.
        if error.is_timeout() && !error.is_connect() {
            Self::TooSlow
        } else {
            Self::NoConnection
        }
    }
}

type Done<A> = std::result::Result<A, Missed>;

pub struct Bucket {
    runtime: Runtime,
    client: OnceLock<Done<Client>>,
}

impl Bucket {
    pub fn new() -> Result<Self> {
        Ok(Self {
            runtime: Builder::new_current_thread().enable_all().build()?,
            client: OnceLock::new(),
        })
    }

    /// Writes a part, and reads it back to see that it is there as it was.
    pub fn keep(&self, put: Address, get: Address, part: Bytes) -> Done<()> {
        let expected = digest(&SHA256, &part);
        self.runtime.block_on(async {
            let size = part.len();
            self.answer(Method::PUT, put, |request| request.body(part)).await?;
            let mut back = self.answer(Method::GET, get, |request| request).await?;
            let found = measured(&mut back, size).await?;
            if found.as_ref() == expected.as_ref() {
                Ok(())
            } else {
                Err(Missed::OtherBytes)
            }
        })
    }

    /// A part that isn't larger than this.
    pub fn take(&self, get: Address, most: usize) -> Done<Vec<u8>> {
        self.runtime.block_on(async {
            let mut answer = self.answer(Method::GET, get, |request| request).await?;
            let mut part = Vec::new();
            while let Some(some) = answer.chunk().await? {
                if part.len() + some.len() > most {
                    return Err(Missed::OtherBytes);
                }
                part.extend(some);
            }
            Ok(part)
        })
    }

    async fn answer(
        &self,
        method: Method,
        Address { url, headers }: Address,
        with: impl FnOnce(RequestBuilder) -> RequestBuilder,
    ) -> Done<Response> {
        let mut request = self.client()?.request(method, url);
        for (name, value) in headers {
            request = request.header(name, value);
        }
        let answer = with(request).send().await?;
        if answer.status().is_success() {
            Ok(answer)
        } else {
            Err(Missed::Refused(answer.status().as_u16()))
        }
    }

    fn client(&self) -> Done<Client> {
        self.client
            .get_or_init(|| {
                let _ = crypto().install_default();
                Ok(Client::builder()
                    .redirect(Policy::none())
                    .connect_timeout(CONNECTING)
                    .timeout(LONGEST)
                    .build()?)
            })
            .clone()
    }
}

async fn measured(from: &mut Response, most: usize) -> Done<Digest> {
    let mut all = Context::new(&SHA256);
    let mut size = 0;
    while let Some(some) = from.chunk().await? {
        size += some.len();
        if size > most {
            return Err(Missed::OtherBytes);
        }
        all.update(&some);
    }
    Ok(all.finish())
}
