//! The only way out of the sandbox. It asks the rules for each connection, so a site counts as soon as it is allowed.

use std::io;
use std::net::{IpAddr, SocketAddr};
use std::sync::Arc;
use std::time::Duration;

use httparse::{EMPTY_HEADER, Request, Status};
use loft_resident::problem::Result;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, copy_bidirectional};
use tokio::net::TcpStream;
use tokio::time::{sleep, timeout};
use tokio_tungstenite::tungstenite::http::Uri;
use tokio_tungstenite::tungstenite::http::uri::Authority;

use crate::link::config::{Network, Rules};
use crate::link::keeper::Keeper;
use crate::link::system;

const HEAD: usize = 64 * 1024;
const FIELDS: usize = 128;
/// Of one connection only, or of who asks this proxy.
const OWN_FIELDS: [&str; 5] = [
    "host",
    "connection",
    "keep-alive",
    "proxy-connection",
    "proxy-authorization",
];
const PATIENCE: Duration = Duration::from_secs(20);

pub async fn proxy(keeper: Arc<Keeper>) -> Result<()> {
    let listening = system::proxy(&keeper.place)?;
    loop {
        match listening.accept().await {
            Ok((one, _)) => {
                let keeper = keeper.clone();
                tokio::spawn(async move { serve(one, &keeper).await });
            }
            // Such as too many open files, which pass.
            Err(_) => sleep(Duration::from_millis(100)).await,
        }
    }
}

struct Asked {
    host: String,
    port: u16,
    /// What the other side is told first: nothing if it is only to be reached.
    first: Vec<u8>,
    is_tunnel: bool,
}

async fn serve(mut one: impl AsyncRead + AsyncWrite + Unpin, keeper: &Keeper) -> io::Result<()> {
    let Ok(Ok(Some(asked))) = timeout(PATIENCE, read(&mut one)).await else {
        return refuse(&mut one, "400 Bad Request", "Loft Link passes on HTTP and HTTPS.").await;
    };
    let rules = keeper.config().rules;
    // Where the sandbox has no network of its own, what runs in there reaches its own servers through here.
    let is_here = !system::HAS_OWN_NETWORK && ["localhost", "127.0.0.1", "::1"].contains(&asked.host.as_str());
    if is_here && let Ok(other) = keeper.reach(asked.port).await {
        return lead(one, other, asked).await;
    }
    if is_here && !(rules.network == Network::List && is_listed(&rules, &asked.host)) {
        let words = format!(
            "Nothing that agents have started here listens on port {}. A person can let them reach all others of this computer: loft link allow localhost",
            asked.port
        );
        return refuse(&mut one, "502 Bad Gateway", &words).await;
    }
    if !is_allowed(&rules, &asked.host) {
        let words = format!(
            "{0} is not allowed on this computer. A person can allow it there: loft link allow {0}",
            asked.host
        );
        return refuse(&mut one, "403 Forbidden", &words).await;
    }
    let other = match reach(&rules, &asked.host, asked.port).await {
        Ok(other) => other,
        Err(error) => return refuse(&mut one, "502 Bad Gateway", &format!("{}: {error}", asked.host)).await,
    };
    lead(one, other, asked).await
}

async fn lead(
    mut one: impl AsyncRead + AsyncWrite + Unpin,
    mut other: impl AsyncRead + AsyncWrite + Unpin,
    asked: Asked,
) -> io::Result<()> {
    if asked.is_tunnel {
        one.write_all(b"HTTP/1.1 200 OK\r\n\r\n").await?;
    }
    other.write_all(&asked.first).await?;
    copy_bidirectional(&mut one, &mut other).await?;
    Ok(())
}

async fn refuse(one: &mut (impl AsyncWrite + Unpin), status: &str, words: &str) -> io::Result<()> {
    let length = words.len() + 1;
    let head = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {length}\r\nConnection: close\r\n\r\n"
    );
    one.write_all(format!("{head}{words}\n").as_bytes()).await?;
    one.shutdown().await
}

async fn read(one: &mut (impl AsyncRead + Unpin)) -> io::Result<Option<Asked>> {
    let mut all = Vec::new();
    loop {
        if all.len() > HEAD || one.read_buf(&mut all).await? == 0 {
            return Ok(None);
        }
        let mut fields = [EMPTY_HEADER; FIELDS];
        let mut head = Request::new(&mut fields);
        match head.parse(&all) {
            Ok(Status::Complete(end)) => return Ok(asked(&head, &all[end..])),
            Ok(Status::Partial) => {}
            Err(_) => return Ok(None),
        }
    }
}

fn asked(head: &Request<'_, '_>, rest: &[u8]) -> Option<Asked> {
    let (method, target) = (head.method?, head.path?);
    if method == "CONNECT" {
        let (host, port) = host_of(&target.parse().ok()?, None)?;
        return Some(Asked {
            host,
            port,
            first: rest.to_vec(),
            is_tunnel: true,
        });
    }
    let target: Uri = target.parse().ok()?;
    if target.scheme_str() != Some("http") {
        return None;
    }
    let (at, path) = (target.authority()?, target.path_and_query()?);
    let (host, port) = host_of(at, Some(80))?;
    // One that becomes something else, as a WebSocket does, is the last one anyway. Any other is for one request only: the
    // next one could be for another site, and nobody would look.
    let is_upgrade = head
        .headers
        .iter()
        .any(|field| field.name.eq_ignore_ascii_case("upgrade"));
    let after = if is_upgrade { "Upgrade" } else { "close" };
    let version = head.version?;
    let mut first = format!("{method} {path} HTTP/1.{version}\r\nHost: {at}\r\nConnection: {after}\r\n").into_bytes();
    for field in head.headers.iter() {
        if !OWN_FIELDS.iter().any(|own| field.name.eq_ignore_ascii_case(own)) {
            first.extend([field.name.as_bytes(), b": ", field.value, b"\r\n"].concat());
        }
    }
    first.extend_from_slice(b"\r\n");
    first.extend_from_slice(rest);
    Some(Asked {
        host,
        port,
        first,
        is_tunnel: false,
    })
}

fn host_of(at: &Authority, usual: Option<u16>) -> Option<(String, u16)> {
    let port = match at.port() {
        Some(port) => port.as_u16(),
        // A port that is none is not the usual one.
        None if at.as_str().ends_with(at.host()) => usual?,
        None => return None,
    };
    let host = at.host().trim_start_matches('[').trim_end_matches(']');
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    (!host.is_empty() && !at.as_str().contains('@')).then_some((host, port))
}

fn is_allowed(rules: &Rules, host: &str) -> bool {
    match rules.network {
        Network::Off => false,
        Network::On => true,
        Network::List => is_listed(rules, host),
    }
}

fn is_listed(rules: &Rules, host: &str) -> bool {
    rules.sites.iter().any(|site| match site.strip_prefix('*') {
        Some(end) => host.len() > end.len() && host.ends_with(end),
        None => host == site,
    })
}

/// Reaches one for whom Loft asks, by the rules that what runs in the sandbox is under.
pub async fn reach_out(rules: &Rules, host: &str, port: u16) -> io::Result<TcpStream> {
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    if !is_allowed(rules, &host) {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    reach(rules, &host, port).await
}

async fn reach(rules: &Rules, host: &str, port: u16) -> io::Result<TcpStream> {
    let found: Vec<SocketAddr> = tokio::net::lookup_host((host, port)).await?.collect();
    let mut last = io::Error::new(
        io::ErrorKind::PermissionDenied,
        "its address is of this computer or its network, which is not allowed",
    );
    for to in found.into_iter().filter(|to| may_reach(rules, host, to.ip())) {
        match timeout(PATIENCE, TcpStream::connect(to)).await {
            Ok(Ok(one)) => return Ok(one),
            Ok(Err(error)) => last = error,
            Err(_) => last = io::ErrorKind::TimedOut.into(),
        }
    }
    Err(last)
}

/// By the address and not by the name alone, as anybody can have a name of theirs lead to an address in here.
fn may_reach(rules: &Rules, host: &str, to: IpAddr) -> bool {
    let to = to.to_canonical();
    let (is_own, is_near) = match to {
        IpAddr::V4(to) => {
            let [first, second, ..] = to.octets();
            // Where servers in clouds tell who asks their secrets.
            let is_own = to.is_loopback() || to.is_unspecified() || to.is_link_local();
            let is_near = to.is_private() || (first == 100 && (64..128).contains(&second));
            (is_own || to.is_multicast() || to.is_broadcast() || first == 0, is_near)
        }
        IpAddr::V6(to) => {
            let is_own = to.is_loopback() || to.is_unspecified() || to.is_unicast_link_local() || to.is_multicast();
            (is_own, to.is_unique_local())
        }
    };
    let is_named = rules.network == Network::List && is_listed(rules, host);
    if is_own {
        is_named && (host == "localhost" || host == to.to_string())
    } else {
        !is_near || is_named
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rules(network: Network, sites: &[&str]) -> Rules {
        Rules {
            network,
            sites: sites.iter().map(|one| (*one).into()).collect(),
            ..Rules::default()
        }
    }

    #[test]
    fn lets_through_what_is_on_the_list() {
        let list = rules(Network::List, &["github.com", "*.npmjs.org"]);
        for host in ["github.com", "registry.npmjs.org", "a.b.npmjs.org"] {
            assert!(is_allowed(&list, host), "{host}");
        }
        for host in [
            "api.github.com",
            "npmjs.org",
            "evilnpmjs.org",
            "github.com.evil.com",
            ".npmjs.org",
        ] {
            assert!(!is_allowed(&list, host), "{host}");
        }
        assert!(!is_allowed(&rules(Network::Off, &["github.com"]), "github.com"));
        assert!(is_allowed(&rules(Network::On, &[]), "example.com"));
    }

    #[test]
    fn reaches_nothing_of_this_computer_or_its_network_that_was_not_named() {
        let may = |rules: &Rules, host: &str, to: &str| may_reach(rules, host, to.parse().unwrap());
        let (on, list) = (
            rules(Network::On, &[]),
            rules(Network::List, &["nas", "a.com", "localhost"]),
        );
        for to in [
            "127.0.0.1",
            "10.0.0.1",
            "192.168.1.1",
            "169.254.169.254",
            "100.64.0.1",
            "0.0.0.0",
            "::1",
            "fd00::1",
            "fe80::1",
            "::ffff:127.0.0.1",
            "::ffff:10.0.0.1",
        ] {
            assert!(!may(&on, "a.com", to), "{to}");
        }
        assert!(may(&on, "a.com", "93.184.215.14") && may(&on, "a.com", "2606:2800:21f::1"));
        assert!(may(&list, "nas", "192.168.1.1"));
        assert!(!may(&list, "a.com", "127.0.0.1") && !may(&list, "a.com", "169.254.169.254"));
        assert!(may(&list, "localhost", "127.0.0.1"));
    }

    #[tokio::test]
    async fn reaches_out_for_loft_only_where_the_sandbox_may() {
        let listening = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listening.local_addr().unwrap().port();
        let kind = async |rules: &Rules, host: &str| reach_out(rules, host, port).await.map_err(|error| error.kind());
        let denied = Some(io::ErrorKind::PermissionDenied);
        assert_eq!(kind(&rules(Network::Off, &[]), "example.com").await.err(), denied);
        assert_eq!(
            kind(&rules(Network::List, &["a.com"]), "example.com").await.err(),
            denied
        );
        assert_eq!(kind(&rules(Network::On, &[]), "127.0.0.1").await.err(), denied);
        assert!(kind(&rules(Network::List, &["localhost"]), "LocalHost.").await.is_ok());
    }

    async fn asked(all: &str) -> Option<Asked> {
        read(&mut all.as_bytes()).await.unwrap()
    }

    #[tokio::test]
    async fn reads_what_is_asked_of_a_proxy() {
        let tunnel = asked("CONNECT GitHub.com:443 HTTP/1.1\r\nHost: github.com\r\n\r\nrest").await;
        let tunnel = tunnel.unwrap();
        assert_eq!(
            (tunnel.host.as_str(), tunnel.port, &tunnel.first[..]),
            ("github.com", 443, &b"rest"[..])
        );
        let plain =
            asked("GET http://a.com:8080?b HTTP/1.1\r\nHost: evil.com\r\nProxy-Connection: a\r\nX: y\r\n\r\n").await;
        let plain = plain.unwrap();
        assert_eq!((plain.host.as_str(), plain.port), ("a.com", 8080));
        let passed = "GET /?b HTTP/1.1\r\nHost: a.com:8080\r\nConnection: close\r\nX: y\r\n\r\n";
        assert_eq!(String::from_utf8(plain.first).unwrap(), passed);
        let socket =
            asked("GET http://a.com/ HTTP/1.1\r\nHost: a.com\r\nconnection: upgrade\r\nupgrade: websocket\r\n\r\n")
                .await;
        let passed = "GET / HTTP/1.1\r\nHost: a.com\r\nConnection: Upgrade\r\nupgrade: websocket\r\n\r\n";
        assert_eq!(String::from_utf8(socket.unwrap().first).unwrap(), passed);
        let six = asked("CONNECT [::1]:80 HTTP/1.1\r\n\r\n").await.unwrap();
        assert_eq!((six.host.as_str(), six.port), ("::1", 80));
        for head in [
            "GET / HTTP/1.1\r\n\r\n",
            "GET https://a.com/ HTTP/1.1\r\n\r\n",
            "GET http://a.com:x/ HTTP/1.1\r\n\r\n",
            "GET http://a.com:/ HTTP/1.1\r\n\r\n",
            "CONNECT a.com HTTP/1.1\r\n\r\n",
            "CONNECT a.com:99999 HTTP/1.1\r\n\r\n",
            "GET http://a@b.com/ HTTP/1.1\r\n\r\n",
            // Two servers could take these for two requests, or for another one.
            "GET http://a.com/ HTTP/1.1\r\nX: y\r\n z\r\n\r\n",
            "GET http://a.com/ HTTP/1.1\r\nContent-Length : 5\r\n\r\n",
            "GET http://a.com/ HTTP/1.1\r\nX: y\r\n",
            "x\r\n\r\n",
        ] {
            assert!(asked(head).await.is_none(), "{head}");
        }
    }
}
