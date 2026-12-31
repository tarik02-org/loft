//! `msb` and libkrunfw, which run the machines. They are not in this program: Loft gets them from microsandbox's release,
//! and gives them out as it does this program. So this server asks nobody but its Loft.

use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::time::Duration;

use loft_resident::files::{text_of, write_private};
use loft_resident::loft::Loft;
use loft_resident::problem::{Problem, Result};
use microsandbox::config;
use microsandbox::setup::{InstallOptions, InstallSource, install_runtime};
use tokio::time::sleep;

use crate::given::get;
use crate::system;

const VERSION: &str = env!("RUNTIME_VERSION");
const FILE: &str = env!("RUNTIME_FILE");
/// Of the archive. Whatever is on the way, nothing else is taken.
const SHA256: &str = env!("RUNTIME_SHA256");
const AGAIN: Duration = Duration::from_secs(60);

/// Says which version was brought.
fn note(home: &Path) -> PathBuf {
    home.join("runtime")
}

pub fn is_there(home: &Path) -> Result<bool> {
    Ok(text_of(&note(home))?.as_deref() == Some(VERSION))
}

/// Why no machine can run yet.
pub fn missing() -> String {
    format!(
        "microsandbox {VERSION} isn't downloaded from Loft yet, and no sandbox can run without it. Loft tries again every minute"
    )
}

/// Puts them into the home of microsandbox, unless they are there. The library would leave others that are there, of
/// whatever version. Machines that run keep theirs.
pub async fn bring(home: &Path, loft: &Loft) -> Result<()> {
    if is_there(home)? {
        return Ok(());
    }
    println!("Downloading microsandbox {VERSION} from {}", loft.address);
    let failed = |why: String| Problem::said(format!("Couldn't download microsandbox {VERSION}: {why}"));
    let archive = home.join("runtime.tar.gz");
    write_private(&archive, &get(loft, FILE).await.map_err(failed)?, 0o600)?;
    // Of half of them, as after a power cut, the library would leave the rest as it is, and fail.
    for part in ["bin", "lib"] {
        match std::fs::remove_dir_all(home.join(part)) {
            Err(error) if error.kind() != ErrorKind::NotFound => return Err(error.into()),
            _ => {}
        }
    }
    let options = InstallOptions {
        source: InstallSource::Archive(archive.clone()),
        force: true,
        expected_archive_sha256: Some(SHA256.into()),
        ..InstallOptions::default()
    };
    let done = async { install_runtime(&*config::config()?, options).await }.await;
    std::fs::remove_file(&archive)?;
    done.map_err(|error| failed(error.to_string()))?;
    write_private(&note(home), VERSION.as_bytes(), 0o600)
}

/// Tries that until they are there.
pub async fn come(home: &Path, loft: &Loft) {
    while let Err(problem) = bring(home, loft).await {
        eprintln!("{problem}");
        sleep(AGAIN).await;
    }
}

/// Takes away what microsandbox keeps outside of its home: the shared memory with how busy the machines are.
pub fn forget() -> Result<()> {
    let config = config::config().map_err(|error| Problem::said(error.to_string()))?;
    system::forget(&config.metrics_registry_shm_name())
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use data_encoding::BASE64;
    use loft_resident::loft::crypto;
    use rcgen::{CertificateParams, KeyPair, PublicKeyData};
    use ring::digest::{SHA256, digest};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;
    use tokio_rustls::TlsAcceptor;
    use tokio_rustls::rustls::ServerConfig;

    use super::*;

    /// Whoever takes a newer library writes its version and the checksums of its release into `Runtime.ts`.
    #[test]
    fn is_of_the_version_that_the_library_is_of() {
        assert_eq!(InstallOptions::default().version, VERSION);
    }

    /// Answers once, and tells what was asked for.
    async fn loft_that_says(answer: &'static str) -> (Loft, tokio::task::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = Loft::at(&format!("http://{}", listener.local_addr().unwrap()));
        let asked = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut request = vec![0; 4096];
            let read = socket.read(&mut request).await.unwrap();
            socket.write_all(answer.as_bytes()).await.unwrap();
            String::from_utf8_lossy(&request[..read])
                .lines()
                .next()
                .unwrap()
                .to_owned()
        });
        (address, asked)
    }

    #[tokio::test]
    async fn gets_the_file_from_loft_by_its_name() {
        let (loft, asked) =
            loft_that_says("HTTP/1.1 200 OK\r\ncontent-length: 5\r\nconnection: close\r\n\r\nbytes").await;
        assert_eq!(get(&loft, FILE).await.unwrap(), b"bytes");
        assert_eq!(asked.await.unwrap(), format!("GET /link/files/{FILE} HTTP/1.1"));
    }

    #[tokio::test]
    async fn gets_it_over_tls_from_the_loft_whose_key_it_was_told_and_from_no_other() {
        let key = KeyPair::generate().unwrap();
        let certificate = CertificateParams::default().self_signed(&key).unwrap();
        let config = ServerConfig::builder_with_provider(Arc::new(crypto()))
            .with_safe_default_protocol_versions()
            .unwrap()
            .with_no_client_auth()
            .with_single_cert(vec![certificate.der().clone()], key.serialize_der().try_into().unwrap())
            .unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        // People open it without TLS, so that is its address.
        let address = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move {
            let acceptor = TlsAcceptor::from(Arc::new(config));
            while let Ok((socket, _)) = listener.accept().await {
                if let Ok(mut socket) = acceptor.accept(socket).await {
                    let _ = socket.read(&mut [0; 4096]).await;
                    let answer = b"HTTP/1.1 200 OK\r\ncontent-length: 5\r\nconnection: close\r\n\r\nbytes";
                    let _ = socket.write_all(answer).await;
                    let _ = socket.shutdown().await;
                }
            }
        });
        let pin = BASE64.encode(digest(&SHA256, &key.subject_public_key_info()).as_ref());
        let told = |pin: String| Loft {
            address: address.clone(),
            pin: Some(pin),
        };
        assert_eq!(get(&told(pin), FILE).await.unwrap(), b"bytes");
        assert!(get(&told(BASE64.encode(&[7; 32])), FILE).await.is_err());
    }

    #[tokio::test]
    async fn says_what_loft_says_and_not_what_a_proxy_does() {
        let (loft, _) = loft_that_says(
            "HTTP/1.1 503 Service Unavailable\r\ncontent-type: text/plain; charset=utf-8\r\ncontent-length: 9\r\nconnection: close\r\n\r\nNot today",
        )
        .await;
        assert_eq!(get(&loft, FILE).await.unwrap_err(), "Not today");
        let (loft, _) = loft_that_says(
            "HTTP/1.1 502 Bad Gateway\r\ncontent-type: text/html\r\ncontent-length: 6\r\nconnection: close\r\n\r\n<html>",
        )
        .await;
        assert_eq!(
            get(&loft, FILE).await.unwrap_err(),
            format!("{} answered 502 Bad Gateway", loft.address)
        );
    }

    #[tokio::test]
    async fn takes_nothing_else_that_comes_by_its_name() {
        let home = tempfile::tempdir().unwrap();
        let (loft, _) = loft_that_says("HTTP/1.1 200 OK\r\ncontent-length: 5\r\nconnection: close\r\n\r\nother").await;
        assert!(bring(home.path(), &loft).await.is_err());
        assert!(!is_there(home.path()).unwrap());
        assert_eq!(std::fs::read_dir(home.path()).unwrap().count(), 0);
    }
}
