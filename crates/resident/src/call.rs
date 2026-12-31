//! Loft never calls such a program, so it may be behind any router. It calls, and calls again.

use std::sync::Arc;
use std::time::Duration;

use tokio::net::TcpStream;
use tokio::time::timeout;
use tokio_tungstenite::tungstenite::http::Uri;
use tokio_tungstenite::tungstenite::{ClientRequestBuilder, Error};
use tokio_tungstenite::{Connector, MaybeTlsStream, WebSocketStream, connect_async_tls_with_config};

use crate::loft::{Loft, crypto};
use crate::problem::{Problem, Result};

/// So long an answer may take.
pub const PATIENCE: Duration = Duration::from_secs(20);
const LONGEST_WAIT: Duration = Duration::from_secs(20);

pub type Socket = WebSocketStream<MaybeTlsStream<TcpStream>>;

/// rustls does so by itself, but panics where another crate of the program brings a second one, as `microsandbox` does.
fn choose_crypto() {
    // It fails where the program has chosen already.
    let _ = crypto().install_default();
}

/// Whether somebody has answered who has not the key that was asked for.
fn is_another(error: &Error) -> bool {
    let Error::Io(error) = error else {
        return false;
    };
    let found = error.get_ref().and_then(|inner| inner.downcast_ref::<rustls::Error>());
    matches!(
        found,
        Some(rustls::Error::InvalidCertificate(
            rustls::CertificateError::ApplicationVerificationFailure
        ))
    )
}

/// A WebSocket to a path of a Loft. That is as it was, or has the pin of the key that came after.
pub async fn call(loft: &Loft, path: &str) -> Result<(Socket, Loft)> {
    call_as(loft, path, None).await
}

/// The same, for somebody who has a token of it.
pub async fn call_as(loft: &Loft, path: &str, token: Option<&str>) -> Result<(Socket, Loft)> {
    choose_crypto();
    let (address, origin) = (&loft.address, loft.origin()?);
    let url = format!("{}{path}", origin.replacen("http", "ws", 1));
    let url: Uri = url
        .parse()
        .map_err(|_| Problem::said(format!("{address} isn't the address of a Loft server")))?;
    let mut asking = ClientRequestBuilder::new(url);
    if let Some(token) = token {
        asking = asking.with_header("Authorization", format!("Bearer {token}"));
    }
    let (tls, met) = loft.tls()?.unzip();
    let tls = tls.map(|config| Connector::Rustls(Arc::new(config)));
    let connected = timeout(PATIENCE, connect_async_tls_with_config(asking, None, true, tls))
        .await
        .map_err(|_| Problem::said(format!("{address} isn't responding")))?;
    let (socket, _) = connected.map_err(|error| {
        Problem::said(if is_another(&error) {
            format!(
                "The server at {address} has a different key than your Loft had. If you set up Loft again, run the command it shows for a new connection. Otherwise someone may be intercepting the connection"
            )
        } else {
            format!("{address}: {error}")
        })
    })?;
    let now = Loft {
        address: address.clone(),
        pin: met.and_then(|met| met.get().cloned()),
    };
    Ok((socket, now))
}

/// How often it was called in vain.
#[derive(Default)]
pub struct Tries(u32);

impl Tries {
    /// How long to wait before the next one: longer each time, and not the same for all who call, as a server that comes
    /// back would have them all at once.
    pub fn next_wait(&mut self) -> Duration {
        let longest = Duration::from_millis(250 << self.0.min(10)).min(LONGEST_WAIT);
        self.0 += 1;
        let mut one = [0u8; 1];
        // Without random numbers it waits the shortest time, which does no harm.
        let _ = ring::rand::SecureRandom::fill(&ring::rand::SystemRandom::new(), &mut one);
        longest / 2 + (longest / 2) * u32::from(one[0]) / 255
    }

    /// One was not in vain.
    pub fn begin_anew(&mut self) {
        self.0 = 0;
    }
}

#[cfg(test)]
mod tests {
    use data_encoding::BASE64;
    use rcgen::{CertificateParams, KeyPair, PublicKeyData};
    use ring::digest::{SHA256, digest};
    use rustls::ServerConfig;
    use rustls::pki_types::PrivateKeyDer;
    use tokio::net::TcpListener;
    use tokio_rustls::TlsAcceptor;
    use tokio_tungstenite::accept_async;

    use super::*;

    /// Answers WebSockets over TLS with a key of its own, as a Loft at home does. Its port and the pin of the key.
    async fn answering() -> (u16, String) {
        let key = KeyPair::generate().unwrap();
        let certificate = CertificateParams::default().self_signed(&key).unwrap();
        let config = ServerConfig::builder_with_provider(Arc::new(crypto()))
            .with_safe_default_protocol_versions()
            .unwrap()
            .with_no_client_auth()
            .with_single_cert(
                vec![certificate.der().clone()],
                PrivateKeyDer::try_from(key.serialize_der()).unwrap(),
            )
            .unwrap();
        let (acceptor, listener) = (
            TlsAcceptor::from(Arc::new(config)),
            TcpListener::bind("127.0.0.1:0").await.unwrap(),
        );
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            while let Ok((socket, _)) = listener.accept().await {
                if let Ok(socket) = acceptor.accept(socket).await {
                    let _ = accept_async(socket).await;
                }
            }
        });
        let pin = digest(&SHA256, &key.subject_public_key_info());
        (port, BASE64.encode(pin.as_ref()))
    }

    /// The address is without TLS, as that is what people open.
    fn loft(port: u16, pin: &str) -> Loft {
        Loft {
            address: format!("http://127.0.0.1:{port}"),
            pin: Some(pin.into()),
        }
    }

    #[tokio::test]
    async fn speaks_to_the_loft_whose_key_it_was_told_and_to_nobody_in_between() {
        let (own, pin) = answering().await;
        let (between, other) = answering().await;
        assert_ne!(pin, other);
        assert!(call(&loft(own, &pin), "/").await.is_ok());
        let refused = call(&loft(between, &pin), "/").await.unwrap_err().to_string();
        assert!(refused.contains("different key"), "{refused}");
    }

    #[tokio::test]
    async fn does_not_go_on_without_tls_where_nobody_answers_with_it() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            while let Ok((socket, _)) = listener.accept().await {
                let _ = accept_async(socket).await;
            }
        });
        let pin = BASE64.encode(&[7; 32]);
        assert!(call(&Loft::at(&format!("http://127.0.0.1:{port}")), "/").await.is_ok());
        assert!(call(&loft(port, &pin), "/").await.is_err());
    }

    #[test]
    fn has_one_port_for_both_and_names_it() {
        let origin = |address: &str| {
            Loft {
                address: address.into(),
                pin: Some("p".into()),
            }
            .origin()
            .unwrap()
        };
        assert_eq!(origin("http://10.0.0.7:4400"), "https://10.0.0.7:4400");
        assert_eq!(origin("http://nimbus"), "https://nimbus:80");
        assert_eq!(origin("http://[fd00::1]:4400"), "https://[fd00::1]:4400");
    }
}
