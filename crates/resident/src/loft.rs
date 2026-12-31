//! The Loft that a program belongs to. One without a proxy has no certificate that anybody vouches for, and answers TLS
//! with a key of its own. The program is told the hash of that key, the pin, by what connects it, and speaks to no other but
//! to one that comes after it: Loft shows with each key that the one before has signed for it.

use std::sync::{Arc, OnceLock};

use data_encoding::BASE64;
use ring::digest::{SHA256, digest};
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::client::verify_server_cert_signed_by_trust_anchor;
use rustls::crypto::{CryptoProvider, verify_tls12_signature, verify_tls13_signature};
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::server::ParsedCertificate;
use rustls::{CertificateError, ClientConfig, DigitallySignedStruct, Error, RootCertStore, SignatureScheme};
use tokio_tungstenite::tungstenite::http::Uri;

use crate::problem::{Problem, Result};

#[derive(Clone, Debug, PartialEq)]
pub struct Loft {
    /// Such as `https://loft.example.com`, where people open it. With a pin and without, it is known by this.
    pub address: String,
    /// The SHA-256 of its key in Base64, as curl takes it.
    pub pin: Option<String>,
}

impl Loft {
    /// One with a certificate as all others have, or without TLS.
    pub fn at(address: &str) -> Self {
        Self {
            address: address.into(),
            pin: None,
        }
    }

    /// Where it is called. It answers both at one port, which is named, as over TLS another one is left out.
    pub fn origin(&self) -> Result<String> {
        if self.pin.is_none() {
            return Ok(self.address.clone());
        }
        let wrong = || Problem::said(format!("{} isn't the address of a Loft server", self.address));
        let address: Uri = self.address.parse().map_err(|_| wrong())?;
        let host = address.host().ok_or_else(wrong)?;
        let usual = if address.scheme_str() == Some("https") { 443 } else { 80 };
        Ok(format!("https://{host}:{}", address.port_u16().unwrap_or(usual)))
    }

    /// What a program signs that has called it: also the key that answered, so nobody in between can pass that on.
    pub fn signed(&self) -> String {
        match &self.pin {
            Some(pin) => format!("{}\n{pin}", self.address),
            None => self.address.clone(),
        }
    }

    /// How TLS is spoken with it, and by which pin it is known once it has answered; nothing if that is as with everybody.
    pub fn tls(&self) -> Result<Option<(ClientConfig, Arc<Met>)>> {
        let Some(pin) = &self.pin else {
            return Ok(None);
        };
        let (crypto, met) = (Arc::new(crypto()), Arc::new(Met::new()));
        let pinned = Pinned {
            pin: pin.clone(),
            crypto: crypto.clone(),
            met: met.clone(),
        };
        let config = ClientConfig::builder_with_provider(crypto)
            .with_safe_default_protocol_versions()
            .map_err(|error| Problem::said(error.to_string()))?
            .dangerous()
            .with_custom_certificate_verifier(Arc::new(pinned))
            .with_no_client_auth();
        Ok(Some((config, met)))
    }
}

#[expect(
    deprecated,
    reason = "ring has no post-quantum algorithms, and the other one takes a C compiler for each system"
)]
pub fn crypto() -> CryptoProvider {
    rustls::crypto::ring::default_provider()
}

/// The pin of who has answered.
pub type Met = OnceLock<String>;

/// Goes by the key alone. Whoever has it shows so by what it signs, as with any certificate.
#[derive(Debug)]
struct Pinned {
    pin: String,
    crypto: Arc<CryptoProvider>,
    met: Arc<Met>,
}

/// One that cannot be read has none.
fn pin_of(certificate: &CertificateDer<'_>) -> Option<String> {
    let key = ParsedCertificate::try_from(certificate).ok()?.subject_public_key_info();
    Some(BASE64.encode(digest(&SHA256, &key).as_ref()))
}

impl Pinned {
    /// Whether the key that is known is among those that came before, each of which has signed for the next one.
    fn is_after(
        &self,
        last: &CertificateDer<'_>,
        others: &[CertificateDer<'_>],
        now: UnixTime,
    ) -> std::result::Result<(), Error> {
        let known = others.iter().find(|one| pin_of(one).as_ref() == Some(&self.pin));
        let mut root = RootCertStore::empty();
        root.add(known.ok_or(ANOTHER)?.clone().into_owned())?;
        let algorithms = self.crypto.signature_verification_algorithms.all;
        verify_server_cert_signed_by_trust_anchor(&last.try_into()?, &root, others, now, algorithms)
    }
}

const ANOTHER: Error = Error::InvalidCertificate(CertificateError::ApplicationVerificationFailure);

impl ServerCertVerifier for Pinned {
    fn verify_server_cert(
        &self,
        certificate: &CertificateDer<'_>,
        others: &[CertificateDer<'_>],
        _: &ServerName<'_>,
        _: &[u8],
        now: UnixTime,
    ) -> std::result::Result<ServerCertVerified, Error> {
        let pin = pin_of(certificate).ok_or(ANOTHER)?;
        if pin != self.pin {
            self.is_after(certificate, others, now).map_err(|_| ANOTHER)?;
        }
        let _ = self.met.set(pin);
        Ok(ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        certificate: &CertificateDer<'_>,
        signed: &DigitallySignedStruct,
    ) -> std::result::Result<HandshakeSignatureValid, Error> {
        verify_tls12_signature(
            message,
            certificate,
            signed,
            &self.crypto.signature_verification_algorithms,
        )
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        certificate: &CertificateDer<'_>,
        signed: &DigitallySignedStruct,
    ) -> std::result::Result<HandshakeSignatureValid, Error> {
        verify_tls13_signature(
            message,
            certificate,
            signed,
            &self.crypto.signature_verification_algorithms,
        )
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.crypto.signature_verification_algorithms.supported_schemes()
    }
}

#[cfg(test)]
mod tests {
    use rcgen::{BasicConstraints, CertificateParams, DnType, IsCa, Issuer, KeyPair, PublicKeyData};

    use super::*;

    fn params(is_ca: IsCa) -> CertificateParams {
        let mut params = CertificateParams::default();
        params.distinguished_name.push(DnType::CommonName, "Loft");
        params.is_ca = is_ca;
        params
    }

    /// What Loft shows with the last of these keys, as `OwnTlsLive.ts` has it.
    fn shown(keys: &[KeyPair]) -> Vec<CertificateDer<'static>> {
        let first = params(IsCa::NoCa).self_signed(&keys[0]).unwrap().der().clone();
        let by_the_one_before = |at: usize, is_ca: IsCa| {
            let own = params(IsCa::NoCa);
            let before = Issuer::from_params(&own, &keys[at - 1]);
            params(is_ca).signed_by(&keys[at], &before).unwrap().der().clone()
        };
        let last = keys.len() - 1;
        if last == 0 {
            return vec![first];
        }
        let signer = |at| by_the_one_before(at, IsCa::Ca(BasicConstraints::Unconstrained));
        let mut all = vec![by_the_one_before(last, IsCa::NoCa)];
        all.extend((1..last).rev().map(signer));
        all.push(first);
        all
    }

    fn pin(key: &KeyPair) -> String {
        BASE64.encode(digest(&SHA256, &key.subject_public_key_info()).as_ref())
    }

    /// The pin by which a Loft is known from then on, or that it is taken for another one.
    fn met(known: &str, certificates: &[CertificateDer<'static>]) -> std::result::Result<String, Error> {
        let pinned = Pinned {
            pin: known.into(),
            crypto: Arc::new(crypto()),
            met: Arc::default(),
        };
        let name = ServerName::try_from("10.0.0.7").unwrap();
        let (last, others) = certificates.split_first().unwrap();
        pinned.verify_server_cert(last, others, &name, &[], UnixTime::now())?;
        Ok(pinned.met.get().unwrap().clone())
    }

    fn keys(count: usize) -> Vec<KeyPair> {
        (0..count).map(|_| KeyPair::generate().unwrap()).collect()
    }

    #[test]
    fn follows_the_keys_that_each_have_signed_for_the_next_one() {
        let keys = keys(8);
        for count in 1..=keys.len() {
            let (certificates, last) = (shown(&keys[..count]), pin(&keys[count - 1]));
            for key in &keys[..count] {
                assert_eq!(met(&pin(key), &certificates), Ok(last.clone()));
            }
        }
    }

    #[test]
    fn does_not_go_back_to_a_key_from_before_nor_to_one_that_only_shows_the_known_one() {
        let (own, others) = (keys(3), keys(2));
        assert_eq!(met(&pin(&own[2]), &shown(&own[..2])), Err(ANOTHER));
        // Somebody in between has what Loft shows, as everybody has, but none of its keys.
        let mut mixed = shown(&others);
        mixed.extend(shown(&own));
        for known in &own {
            assert_eq!(met(&pin(known), &mixed), Err(ANOTHER));
        }
    }
}
