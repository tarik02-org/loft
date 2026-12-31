//! The address of a Loft, and whether others could be on the way to it.

use std::net::{IpAddr, SocketAddr};

use loft_resident::problem::{Problem, Result};
use tokio::net::TcpSocket;
use tokio_tungstenite::tungstenite::http::Uri;

/// The address of a Loft as a person writes it.
pub fn server_of(text: &str) -> Result<String> {
    let wrong = || Problem::said(format!("“{text}” isn't the address of a Loft server"));
    let text = text.trim();
    let whole = if text.contains("://") {
        text.to_owned()
    } else {
        format!("https://{text}")
    };
    let url: Uri = whole.parse().map_err(|_| wrong())?;
    let (scheme, at) = (url.scheme_str().ok_or_else(wrong)?, url.authority().ok_or_else(wrong)?);
    if at.as_str().contains('@') {
        return Err(wrong());
    }
    let usual = match scheme {
        "https" => ":443",
        "http" => ":80",
        _ => return Err(wrong()),
    };
    let at = at.as_str().to_lowercase();
    Ok(format!("{scheme}://{}", at.strip_suffix(usual).unwrap_or(&at)))
}

/// Whether others could be on the way to a Loft, as `server_of` has it.
pub fn is_open(server: &str) -> bool {
    let host = server.parse::<Uri>().ok().and_then(|url| url.host().map(str::to_owned));
    server.starts_with("http://") && !host.is_some_and(|host| is_here(&host))
}

/// Whether it is an address of this computer: only one of its own can be taken for a socket.
fn is_here(host: &str) -> bool {
    let Ok(address) = host.trim_matches(['[', ']']).parse::<IpAddr>() else {
        return host == "localhost";
    };
    let socket = if address.is_ipv4() {
        TcpSocket::new_v4()
    } else {
        TcpSocket::new_v6()
    };
    address.is_loopback() || socket.is_ok_and(|socket| socket.bind(SocketAddr::new(address, 0)).is_ok())
}

#[cfg(test)]
mod tests {
    use std::net::UdpSocket;

    use super::*;

    #[test]
    fn takes_the_address_of_a_loft_as_a_person_writes_it() {
        for (text, server) in [
            ("loft.example.com", "https://loft.example.com"),
            ("https://Loft.example.com:443/settings?a#b", "https://loft.example.com"),
            ("https://nas:8443", "https://nas:8443"),
            ("http://localhost:4400/", "http://localhost:4400"),
            ("http://NAS:80", "http://nas"),
        ] {
            assert_eq!(server_of(text).unwrap(), server);
        }
        for text in ["", "ftp://a.com", "https://me:secret@a.com", "a b"] {
            assert!(server_of(text).is_err(), "{text}");
        }
    }

    #[test]
    fn knows_a_way_that_others_could_be_on() {
        for server in [
            "http://loft.example.com",
            "http://nas:4400",
            "http://localhost.a.com",
            // Of examples, so no computer has them.
            "http://192.0.2.7:4400",
            "http://[2001:db8::7]:4400",
        ] {
            assert!(is_open(server), "{server}");
        }
        // Nothing is sent by that: the system only says which of its addresses it would take.
        let towards_others = UdpSocket::bind("0.0.0.0:0").unwrap();
        towards_others.connect("192.0.2.7:9").unwrap();
        let own = towards_others.local_addr().unwrap().ip();
        assert!(!own.is_loopback());
        for server in [
            "https://loft.example.com",
            "https://192.0.2.7",
            "http://localhost:4400",
            "http://127.0.0.1",
            "http://[::1]:4400",
            &format!("http://{own}:4400"),
        ] {
            assert!(!is_open(server), "{server}");
        }
    }
}
