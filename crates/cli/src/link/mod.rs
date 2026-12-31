//! Loft Link: agents of a Loft work on this computer, in the folders that its person chose, and in nothing else.

pub mod command;
pub mod config;
pub mod control;
mod keeper;
pub mod place;
mod proxy;
mod relay;
pub mod system;
mod words;

/// The key by which this computer's link knows a Loft, if it is the same one.
pub fn pin_of(program: &crate::program::Program, address: &str) -> Option<String> {
    let place = place::Place::of(program.clone());
    let config = config::Config::read(&place.config()).ok().flatten()?;
    config.pin.filter(|_| config.server == address)
}
