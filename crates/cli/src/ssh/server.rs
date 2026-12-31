//! The SSH server in an environment. It speaks over its own stdin and stdout with whoever is at the other end of Loft,
//! which has said who that is. So it asks for no key, and its own is a new one each time.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use loft_resident::problem::{Problem, Result};
use russh::keys::{Algorithm, PrivateKey};
use russh::server::{Auth, ChannelOpenHandle, Config, Handler, Msg, Session, run_stream};
use russh::{Channel, ChannelId, ChannelOpenFailure, Pty};
use tokio::io::{AsyncRead, AsyncWrite, copy_bidirectional, duplex};
use tokio::net::TcpStream;

use crate::ssh::copy::stay;
use crate::ssh::files::Files;
use crate::ssh::runs::{Asked, Screen, Size, end, run};

/// A laptop whose lid was closed says nothing any more. By this it is known, and the environment may go to sleep.
const ASKS_EVERY: Duration = Duration::from_secs(15);
const UNANSWERED: usize = 3;

/// Until the other end has gone. Whatever it has to say to a person goes to stderr.
pub async fn serve() -> Result<()> {
    let key =
        PrivateKey::random(&mut rand::rng(), Algorithm::Ed25519).map_err(|error| Problem::said(error.to_string()))?;
    let mut config = Config::default();
    config.keys = vec![key];
    config.inactivity_timeout = None;
    config.keepalive_interval = Some(ASKS_EVERY);
    config.keepalive_max = UNANSWERED;
    let stream = tokio::io::join(tokio::io::stdin(), tokio::io::stdout());
    let session = run_stream(Arc::new(config), stream, Visitor::default())
        .await
        .map_err(|error| Problem::said(error.to_string()))?;
    // However it ends, it is over: a connection that broke is nothing that somebody has to hear of.
    tokio::select! {
        _ = session => {}
        () = stay() => {}
    }
    Ok(())
}

#[derive(Default)]
struct Visitor {
    /// Those on which nothing runs yet.
    waiting: HashMap<ChannelId, Waiting>,
    screens: HashMap<ChannelId, Screen>,
    has_said: bool,
}

struct Waiting {
    channel: Channel<Msg>,
    asked: Asked,
}

type Done = std::result::Result<(), russh::Error>;

impl Visitor {
    fn begin(&mut self, id: ChannelId, line: Option<String>, session: &mut Session) -> Done {
        let Some(Waiting { channel, asked }) = self.waiting.remove(&id) else {
            return session.channel_failure(id);
        };
        match run(channel, asked, line, session.handle()) {
            Ok(screen) => {
                self.screens.extend(screen.map(|screen| (id, screen)));
                session.channel_success(id)
            }
            Err(problem) => {
                eprintln!("{problem}");
                session.channel_failure(id)
            }
        }
    }

    /// On macOS and Windows the sandbox of Loft Link lets nothing reach a port of its own. An editor only says that it did
    /// not connect.
    fn say_why(&mut self, error: &std::io::Error) {
        if error.kind() == std::io::ErrorKind::PermissionDenied && !self.has_said {
            self.has_said = true;
            eprintln!(
                "Editors can't connect here: Loft Link's sandbox blocks ports on this computer. A shell and files work"
            );
        }
    }

    async fn lead<To: AsyncRead + AsyncWrite + Unpin + Send + 'static>(
        &mut self,
        channel: Channel<Msg>,
        reply: ChannelOpenHandle,
        connected: std::io::Result<To>,
    ) {
        match connected {
            Ok(mut to) => {
                reply.accept().await;
                tokio::spawn(async move {
                    let mut from = channel.into_stream();
                    let _ = copy_bidirectional(&mut from, &mut to).await;
                });
            }
            Err(error) => {
                self.say_why(&error);
                reply.reject(ChannelOpenFailure::ConnectFailed).await;
            }
        }
    }
}

impl Handler for Visitor {
    type Error = russh::Error;

    async fn auth_none(&mut self, _: &str) -> std::result::Result<Auth, Self::Error> {
        Ok(Auth::Accept)
    }

    async fn channel_open_session(&mut self, channel: Channel<Msg>, reply: ChannelOpenHandle, _: &mut Session) -> Done {
        let asked = Asked::default();
        self.waiting.insert(channel.id(), Waiting { channel, asked });
        reply.accept().await;
        Ok(())
    }

    async fn channel_open_direct_tcpip(
        &mut self,
        channel: Channel<Msg>,
        host: &str,
        port: u32,
        _: &str,
        _: u32,
        reply: ChannelOpenHandle,
        _: &mut Session,
    ) -> Done {
        let connected = match u16::try_from(port) {
            Ok(port) => TcpStream::connect((host, port)).await,
            Err(_) => Err(std::io::ErrorKind::InvalidInput.into()),
        };
        self.lead(channel, reply, connected).await;
        Ok(())
    }

    async fn channel_open_direct_streamlocal(
        &mut self,
        channel: Channel<Msg>,
        path: &str,
        reply: ChannelOpenHandle,
        _: &mut Session,
    ) -> Done {
        #[cfg(unix)]
        self.lead(channel, reply, tokio::net::UnixStream::connect(path).await)
            .await;
        #[cfg(windows)]
        {
            let _ = (channel, path);
            reply.reject(ChannelOpenFailure::ConnectFailed).await;
        }
        Ok(())
    }

    #[cfg(unix)]
    async fn streamlocal_forward(
        &mut self,
        path: &str,
        session: &mut Session,
    ) -> std::result::Result<bool, Self::Error> {
        Ok(crate::ssh::sockets::listen(path, session.handle())
            .inspect_err(|error| eprintln!("Couldn't listen on {path}: {error}"))
            .is_ok())
    }

    async fn env_request(&mut self, id: ChannelId, name: &str, value: &str, _: &mut Session) -> Done {
        if let Some(one) = self.waiting.get_mut(&id) {
            one.asked.env.push((name.into(), value.into()));
        }
        Ok(())
    }

    async fn pty_request(
        &mut self,
        id: ChannelId,
        term: &str,
        cols: u32,
        rows: u32,
        _: u32,
        _: u32,
        _: &[(Pty, u32)],
        session: &mut Session,
    ) -> Done {
        let Some(one) = self.waiting.get_mut(&id) else {
            return session.channel_failure(id);
        };
        one.asked.env.push(("TERM".into(), term.into()));
        one.asked.screen = Some(Size::of(cols, rows));
        session.channel_success(id)
    }

    async fn window_change_request(
        &mut self,
        id: ChannelId,
        cols: u32,
        rows: u32,
        _: u32,
        _: u32,
        _: &mut Session,
    ) -> Done {
        if let Some(screen) = self.screens.get(&id) {
            screen.resize(Size::of(cols, rows));
        }
        Ok(())
    }

    async fn exec_request(&mut self, id: ChannelId, line: &[u8], session: &mut Session) -> Done {
        self.begin(id, Some(String::from_utf8_lossy(line).into_owned()), session)
    }

    async fn shell_request(&mut self, id: ChannelId, session: &mut Session) -> Done {
        self.begin(id, None, session)
    }

    async fn subsystem_request(&mut self, id: ChannelId, name: &str, session: &mut Session) -> Done {
        match self.waiting.remove(&id) {
            Some(Waiting { channel, .. }) if name == "sftp" => {
                session.channel_success(id)?;
                let handle = session.handle();
                let (own, mut other) = duplex(64 * 1024);
                russh_sftp::server::run(own, Files::default()).await;
                tokio::spawn(async move {
                    let mut from = channel.into_stream();
                    let _ = copy_bidirectional(&mut from, &mut other).await;
                    // Without it `scp` says that it failed.
                    end(&handle, id, 0).await;
                });
                Ok(())
            }
            _ => session.channel_failure(id),
        }
    }

    async fn channel_close(&mut self, id: ChannelId, _: &mut Session) -> Done {
        self.waiting.remove(&id);
        // A terminal that nobody looks at any more is closed, and what runs in it is told so.
        self.screens.remove(&id);
        Ok(())
    }
}
