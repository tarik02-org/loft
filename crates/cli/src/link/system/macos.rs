//! macOS: how what listens in the sandbox is reached.

use std::io;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::process::Command;

use tokio::net::{TcpSocket, TcpStream};

use super::{Connection, ask_door};
use crate::link::place::Place;
use crate::link::words::Closed;

/// Its ports are among those of all others here, so only one is reached at which nobody listens but what is in there.
pub async fn reach(place: &Place, port: u16) -> std::result::Result<Box<dyn Connection>, Closed> {
    let found = tokio::task::spawn_blocking(move || listening(port)).await;
    let Ok(Ok(found)) = found else {
        return Err(Closed::Trouble);
    };
    if found.processes.is_empty() {
        return Err(Closed::Nobody);
    }
    let (_, said) = ask_door(place, &format!("owns {port} {}", found.processes.join(","))).await?;
    match said.as_str() {
        "yes" => {}
        "no" => return Err(Closed::Nobody),
        "forbidden" => return Err(Closed::Forbidden),
        _ => return Err(Closed::Trouble),
    }
    for to in [IpAddr::from(Ipv4Addr::LOCALHOST), Ipv6Addr::LOCALHOST.into()].map(|ip| SocketAddr::new(ip, port)) {
        if (found.at.contains(&to) || is_free(to))
            && let Ok(one) = TcpStream::connect(to).await
        {
            return Ok(Box::new(one));
        }
    }
    Err(Closed::Nobody)
}

/// Who listens on a port, as far as this user can see it, and on which addresses. Those on all of them are not named.
#[derive(Debug, PartialEq)]
struct Listening {
    processes: Vec<String>,
    at: Vec<SocketAddr>,
}

fn listening(port: u16) -> io::Result<Listening> {
    let done = Command::new("/usr/sbin/lsof")
        .args(["-nP", "-sTCP:LISTEN", "-Fpn"])
        .arg(format!("-iTCP:{port}"))
        .output()?;
    Ok(listed(&String::from_utf8_lossy(&done.stdout)))
}

/// A line for each process, and one for each socket of it.
fn listed(text: &str) -> Listening {
    let of = |kind: char| text.lines().filter_map(move |line| line.strip_prefix(kind));
    Listening {
        processes: of('p').map(str::to_owned).collect(),
        at: of('n').filter_map(|name| name.parse().ok()).collect(),
    }
}

/// Whether nobody has this address for themselves. The system leads whoever calls it to them, and not to one who listens
/// on all addresses. One of another user, such as a service of the system, is not seen in any other way.
fn is_free(at: SocketAddr) -> bool {
    let socket = if at.is_ipv4() {
        TcpSocket::new_v4()
    } else {
        TcpSocket::new_v6()
    };
    socket.is_ok_and(|socket| socket.set_reuseaddr(true).and_then(|()| socket.bind(at)).is_ok())
}

#[cfg(test)]
mod tests {
    use std::net::TcpListener;

    use super::*;

    #[test]
    fn reads_who_listens() {
        let found = listed("p41\nf3\nn127.0.0.1:5173\nf4\nn[::1]:5173\np42\nf3\nn*:5173\n");
        assert_eq!(found.processes, ["41", "42"]);
        assert_eq!(
            found.at,
            ["127.0.0.1:5173".parse().unwrap(), "[::1]:5173".parse().unwrap()]
        );
        assert_eq!(
            listed(""),
            Listening {
                processes: vec![],
                at: vec![]
            }
        );
    }

    #[test]
    fn knows_an_address_that_somebody_has() {
        let taken = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let at = taken.local_addr().unwrap();
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        runtime.block_on(async {
            assert!(!is_free(at));
            drop(taken);
            assert!(is_free(at));
        });
    }
}
