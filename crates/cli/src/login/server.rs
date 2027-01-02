//! What is said to Loft to sign in: OAuth, by a browser on this computer (RFC 8252) or by a code (RFC 8628).

use std::sync::Arc;
use std::time::{Duration, UNIX_EPOCH};

use loft_resident::loft::{Loft, Met, crypto};
use loft_resident::problem::{Problem, Result};
use oauth2::basic::{BasicClient, BasicTokenResponse};
use oauth2::{
    AuthUrl, AuthorizationCode, ClientId, CsrfToken, DeviceAuthorizationUrl, DeviceCodeErrorResponseType,
    EndpointNotSet, EndpointSet, ErrorResponse, HttpRequest, HttpResponse, PkceCodeChallenge, PkceCodeVerifier,
    RedirectUrl, RefreshToken, RequestTokenError, StandardDeviceAuthorizationResponse, TokenResponse, TokenUrl, http,
};
use reqwest::StatusCode;
use reqwest::header::CONTENT_TYPE;
use reqwest::redirect::Policy;
use serde::Deserialize;
use serde_json::json;

use crate::login::kept::Tokens;

type Client = BasicClient<EndpointSet, EndpointSet, EndpointNotSet, EndpointNotSet, EndpointSet>;

/// One without a browser on this computer is told of none, but has to name an address.
pub const NOWHERE: &str = "http://127.0.0.1/";
/// Loft gives a token for an hour. One that is about to end is not used any more.
const SPARE: u64 = 60;
/// Of what Loft says in the place of a file.
const LONGEST_REASON: usize = 300;

pub struct Server {
    loft: Loft,
    /// Where it is called.
    origin: String,
    http: reqwest::Client,
    met: Option<Arc<Met>>,
}

/// What a person sees in the browser of this computer, and what is needed once they come back from it.
pub struct Page {
    pub url: String,
    pub state: CsrfToken,
    pub back: String,
    pub verifier: PkceCodeVerifier,
}

pub enum Renewed {
    Tokens(Tokens),
    /// Somebody has ended it in Loft, or it was not used for too long.
    Ended,
}

#[derive(Deserialize)]
struct Registered {
    client_id: String,
}

#[derive(Deserialize)]
struct Known {
    name: String,
}

impl Server {
    pub fn new(loft: Loft) -> Result<Self> {
        let building = reqwest::Client::builder()
            .redirect(Policy::none())
            .timeout(Duration::from_secs(20));
        let (building, met) = match loft.tls()? {
            Some((config, met)) => (building.tls_backend_preconfigured(config), Some(met)),
            None => {
                // Another part of this process may have said the same before.
                let _ = crypto().install_default();
                (building, None)
            }
        };
        Ok(Self {
            origin: loft.origin()?,
            http: building.build().map_err(|error| why(&error))?,
            loft,
            met,
        })
    }

    /// With the key by which it is known from now on.
    pub fn loft(&self) -> Loft {
        let met = self.met.as_ref().and_then(|met| met.get().cloned());
        Loft {
            address: self.loft.address.clone(),
            pin: met.or_else(|| self.loft.pin.clone()),
        }
    }

    /// What the tokens are good for: it is named as people know this Loft, however it is called.
    fn resource(&self) -> String {
        format!("{}/api/cli", self.loft.address)
    }

    fn client(&self, id: &str) -> Result<Client> {
        let url = |base: &str, path: &str| format!("{base}{path}");
        let wrong = |error: oauth2::url::ParseError| Problem::said(format!("{}: {error}", self.loft.address));
        Ok(BasicClient::new(ClientId::new(id.into()))
            .set_auth_uri(AuthUrl::new(url(&self.loft.address, "/authorize")).map_err(wrong)?)
            .set_token_uri(TokenUrl::new(url(&self.origin, "/oauth/token")).map_err(wrong)?)
            .set_device_authorization_url(
                DeviceAuthorizationUrl::new(url(&self.origin, "/oauth/device")).map_err(wrong)?,
            ))
    }

    /// What Loft gives out for other machines under this name, or nothing.
    pub async fn file(&self, name: &str) -> Result<Option<Vec<u8>>> {
        let asked = self
            .http
            .get(format!("{}/link/files/{name}", self.origin))
            // It is some megabytes, also over a slow line.
            .timeout(Duration::from_secs(15 * 60));
        let answer = asked.send().await.map_err(|error| self.away(&error))?;
        let is_said = answer
            .headers()
            .get(CONTENT_TYPE)
            .is_some_and(|kind| kind.as_bytes().starts_with(b"text/plain"));
        if answer.status() == StatusCode::SERVICE_UNAVAILABLE && is_said {
            // Loft couldn't get it itself, and says so.
            let said = answer.text().await.map_err(|error| self.away(&error))?;
            return Err(Problem::said(said.chars().take(LONGEST_REASON).collect::<String>()));
        }
        if !answer.status().is_success() {
            return Ok(None);
        }
        let bytes = answer.bytes().await.map_err(|error| self.away(&error))?;
        Ok(Some(bytes.into()))
    }

    /// Says to Loft what this program is called, and gets the word by which it is known there.
    pub async fn register(&self, name: &str, back: &str) -> Result<String> {
        let answer = self
            .http
            .post(format!("{}/oauth/register", self.origin))
            .json(&json!({ "client_name": name, "redirect_uris": [back] }))
            .send()
            .await
            .map_err(|error| self.away(&error))?;
        if !answer.status().is_success() {
            return Err(Problem::said(format!(
                "{} isn't a Loft server that this program can sign in to",
                self.loft.address
            )));
        }
        let Registered { client_id } = answer.json().await.map_err(|_| {
            Problem::said(format!(
                "{} isn't a Loft server that this program can sign in to",
                self.loft.address
            ))
        })?;
        Ok(client_id)
    }

    pub fn page(&self, client: &str, back: String) -> Result<Page> {
        let (challenge, verifier) = PkceCodeChallenge::new_random_sha256();
        let client = self.client(client)?.set_redirect_uri(redirect(&back)?);
        let (url, state) = client
            .authorize_url(CsrfToken::new_random)
            .set_pkce_challenge(challenge)
            .add_extra_param("resource", self.resource())
            .url();
        Ok(Page {
            url: url.into(),
            state,
            back,
            verifier,
        })
    }

    pub async fn by_page(&self, client: &str, page: Page, code: String) -> Result<Tokens> {
        self.client(client)?
            .set_redirect_uri(redirect(&page.back)?)
            .exchange_code(AuthorizationCode::new(code))
            .set_pkce_verifier(page.verifier)
            .add_extra_param("resource", self.resource())
            .request_async(&|request| self.send(request))
            .await
            .map_err(|error| self.refused(error))
            .and_then(tokens_of)
    }

    pub async fn wait(&self, client: &str) -> Result<StandardDeviceAuthorizationResponse> {
        self.client(client)?
            .exchange_device_code()
            .add_extra_param("resource", self.resource())
            .request_async(&|request| self.send(request))
            .await
            .map_err(|error| match error {
                RequestTokenError::Request(problem) => problem,
                _ => Problem::said(format!(
                    "Too many computers are waiting to sign in to {}. Try again in a minute",
                    self.loft.address
                )),
            })
    }

    /// Asks until somebody has answered in Loft.
    pub async fn by_code(&self, client: &str, waits: &StandardDeviceAuthorizationResponse) -> Result<Tokens> {
        self.client(client)?
            .exchange_device_access_token(waits)
            .add_extra_param("resource", self.resource())
            .request_async(&|request| self.send(request), tokio::time::sleep, None)
            .await
            .map_err(|error| match &error {
                RequestTokenError::ServerResponse(said) => match said.error() {
                    DeviceCodeErrorResponseType::AccessDenied => Problem::said("This computer was declined in Loft"),
                    DeviceCodeErrorResponseType::ExpiredToken => {
                        Problem::said("The code expired before this computer was allowed")
                    }
                    _ => self.refused(error),
                },
                _ => self.refused(error),
            })
            .and_then(tokens_of)
    }

    pub async fn renew(&self, client: &str, refresh: &str) -> Result<Renewed> {
        let renewed = self
            .client(client)?
            .exchange_refresh_token(&RefreshToken::new(refresh.into()))
            .add_extra_param("resource", self.resource())
            .request_async(&|request| self.send(request))
            .await;
        match renewed {
            Ok(answer) => tokens_of(answer).map(Renewed::Tokens),
            Err(RequestTokenError::ServerResponse(_)) => Ok(Renewed::Ended),
            Err(error) => Err(self.refused(error)),
        }
    }

    /// Ends the access that a token is of. `oauth2` does that only over TLS, which this computer has none of to itself.
    pub async fn revoke(&self, client: &str, token: &str) -> Result<()> {
        self.http
            .post(format!("{}/oauth/revoke", self.origin))
            .form(&[("token", token), ("client_id", client)])
            .send()
            .await
            .and_then(reqwest::Response::error_for_status)
            .map(drop)
            .map_err(|error| self.away(&error))
    }

    /// What Loft calls who has this token, or nothing if it is good no more.
    pub async fn name_of(&self, access: &str) -> Result<Option<String>> {
        let answer = self
            .http
            .get(format!("{}/api/cli", self.origin))
            .bearer_auth(access)
            .send()
            .await
            .map_err(|error| self.away(&error))?;
        if answer.status() == StatusCode::UNAUTHORIZED {
            return Ok(None);
        }
        // Loft says in words that somebody has turned it off. A page of a proxy is not for a terminal.
        let is_said = answer
            .headers()
            .get(CONTENT_TYPE)
            .is_some_and(|kind| kind.as_bytes().starts_with(b"text/plain"));
        if answer.status() == StatusCode::SERVICE_UNAVAILABLE && is_said {
            return Err(Problem::said(answer.text().await.map_err(|error| self.away(&error))?));
        }
        let Known { name } = answer
            .error_for_status()
            .map_err(|error| self.away(&error))?
            .json()
            .await
            .map_err(|error| self.away(&error))?;
        Ok(Some(name))
    }

    pub async fn answers(&self) -> bool {
        let asking = self.http.get(format!("{}/api/health", self.origin)).send();
        asking.await.is_ok_and(|answer| answer.status().is_success())
    }

    /// Those that who has this token gets into.
    pub async fn environments(&self, access: &str) -> Result<Vec<String>> {
        self.http
            .get(format!("{}/api/cli/environments", self.origin))
            .bearer_auth(access)
            .send()
            .await
            .and_then(reqwest::Response::error_for_status)
            .map_err(|error| self.away(&error))?
            .json()
            .await
            .map_err(|error| self.away(&error))
    }

    async fn send(&self, request: HttpRequest) -> Result<HttpResponse> {
        let request = request.try_into().map_err(|error| why(&error))?;
        let answer = self.http.execute(request).await.map_err(|error| self.away(&error))?;
        let mut building = http::Response::builder().status(answer.status());
        for (name, value) in answer.headers() {
            building = building.header(name, value);
        }
        let body = answer.bytes().await.map_err(|error| self.away(&error))?;
        building
            .body(body.to_vec())
            .map_err(|error| Problem::said(error.to_string()))
    }

    fn away(&self, error: &reqwest::Error) -> Problem {
        Problem::said(format!("{} isn't responding: {}", self.loft.address, why(error)))
    }

    fn refused<Said: ErrorResponse>(&self, error: RequestTokenError<Problem, Said>) -> Problem {
        match error {
            RequestTokenError::Request(problem) => problem,
            _ => Problem::said(format!("{} didn't accept this computer", self.loft.address)),
        }
    }
}

fn redirect(back: &str) -> Result<RedirectUrl> {
    RedirectUrl::new(back.into()).map_err(|error| Problem::said(error.to_string()))
}

/// The last of what is behind it: what is before that is said of every request.
fn why(error: &reqwest::Error) -> Problem {
    let mut last: &dyn std::error::Error = error;
    while let Some(next) = last.source() {
        last = next;
    }
    Problem::said(last.to_string())
}

pub fn now() -> u64 {
    UNIX_EPOCH.elapsed().unwrap_or_default().as_secs()
}

fn tokens_of(answer: BasicTokenResponse) -> Result<Tokens> {
    let refresh = answer
        .refresh_token()
        .ok_or_else(|| Problem::said("Loft didn't return what's needed to stay signed in"))?;
    Ok(Tokens {
        access: answer.access_token().secret().clone(),
        refresh: refresh.secret().clone(),
        until: now() + answer.expires_in().unwrap_or_default().as_secs(),
    })
}

impl Tokens {
    pub fn is_good(&self) -> bool {
        self.until > now() + SPARE
    }
}
