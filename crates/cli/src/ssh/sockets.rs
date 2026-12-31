//! Sockets that whoever is at the other end of Loft has listened on here, such as that of an agent for SSH keys.

use std::fs::{Permissions, set_permissions};
use std::os::unix::fs::PermissionsExt;
use std::time::Duration;

use russh::server::Handle;
use tokio::io::copy_bidirectional;
use tokio::net::UnixListener;
use tokio::time::sleep;

/// Without files left to open there is nobody to take for a moment.
const AGAIN: Duration = Duration::from_millis(100);

/// Leads all that connect there to the other end, until this program ends. The file stays, as it does with OpenSSH.
pub fn listen(path: &str, handle: Handle) -> std::io::Result<()> {
    let listener = UnixListener::bind(path)?;
    set_permissions(path, Permissions::from_mode(0o600))?;
    let path = path.to_owned();
    tokio::spawn(async move {
        loop {
            let Ok((mut from, _)) = listener.accept().await else {
                sleep(AGAIN).await;
                continue;
            };
            let (handle, path) = (handle.clone(), path.clone());
            tokio::spawn(async move {
                if let Ok(channel) = handle.channel_open_forwarded_streamlocal(path).await {
                    let _ = copy_bidirectional(&mut from, &mut channel.into_stream()).await;
                }
            });
        }
    });
    Ok(())
}
