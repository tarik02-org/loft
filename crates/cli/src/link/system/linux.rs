//! Linux: how what listens in the sandbox is reached.

use super::{Connection, ask_door};
use crate::link::place::Place;
use crate::link::words::Closed;

/// The door connects to it, as nobody outside can.
pub async fn reach(place: &Place, port: u16) -> std::result::Result<Box<dyn Connection>, Closed> {
    let (one, said) = ask_door(place, &format!("port {port}")).await?;
    match said.as_str() {
        "opened" => Ok(Box::new(one)),
        "nobody" => Err(Closed::Nobody),
        "forbidden" => Err(Closed::Forbidden),
        _ => Err(Closed::Trouble),
    }
}
