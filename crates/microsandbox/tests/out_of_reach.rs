//! With a real machine, so by hand on a server or on a computer with Windows, in a home of its own for microsandbox that
//! has `msb`: `MSB_HOME=… MSB_BACKEND=local LOFT_TEST_OPEN_PORT=22 cargo test --test out_of_reach -- --ignored`. On Windows
//! also with what `system::ENVIRONMENT` has. The port is one at which this computer answers its network already: another
//! one would have Windows ask whoever sits there.
#![allow(clippy::unwrap_used)]

use std::net::{IpAddr, Ipv4Addr, TcpStream, UdpSocket};

use loft_microsandbox::library::{Library, Microsandbox, Most};
use loft_microsandbox::protocol::NewMachine;
use microsandbox::Sandbox;

const NAME: &str = "loft-out-of-reach";
const IMAGE: &str = "ghcr.io/tarik02/containers/sandbox-generic:nightly-20261227-52e8ecd";

/// Where others in its network reach this computer. Nothing is sent for that.
fn own_address() -> IpAddr {
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).unwrap();
    socket.connect(("1.1.1.1", 80)).unwrap();
    socket.local_addr().unwrap().ip()
}

/// Whether the machine gets a connection there.
async fn reaches(host: &str, port: u16) -> bool {
    let call = format!("timeout 10 bash -c '</dev/tcp/{host}/{port}'");
    let machine = Sandbox::get(NAME).await.unwrap();
    machine.exec("bash", ["-c", &call]).await.unwrap().status().success
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs a server that can run machines"]
async fn a_machine_reaches_the_internet_and_not_what_answers_here() {
    let port: u16 = std::env::var("LOFT_TEST_OPEN_PORT").unwrap().parse().unwrap();
    // It is there for who may reach it.
    TcpStream::connect((own_address(), port)).unwrap();

    let library = Microsandbox::default();
    let _ = library.destroy(NAME).await;
    let new = NewMachine {
        id: "out-of-reach".parse().unwrap(),
        image: IMAGE.into(),
        access: None,
        cpus: 1,
        memory_mb: 512,
        disk_mb: Some(1024),
        idle_seconds: 600,
    };
    library.create(NAME, &new, Most { cpus: 1, memory: 512 }).await.unwrap();
    let mut reached = Vec::new();
    for host in [&own_address().to_string(), "host.microsandbox.internal", "ghcr.io"] {
        let port = if host == "ghcr.io" { 443 } else { port };
        if reaches(host, port).await {
            reached.push(host.to_owned());
        }
    }
    let trouble = library.trouble();
    library.destroy(NAME).await.unwrap();
    assert_eq!((reached, trouble), (vec!["ghcr.io".to_owned()], None));
}
