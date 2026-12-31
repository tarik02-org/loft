//! SSH into an environment of a Loft. The person's own `ssh` starts this program in the place of a connection, and Loft
//! starts it in the environment, where it is the server. In between are plain bytes, and nothing listens on a port.

pub mod command;
mod config;
mod copy;
mod files;
mod line;
mod runs;
mod server;
#[cfg(unix)]
mod sockets;
