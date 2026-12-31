//! What the programs of Loft have in common that live on somebody's computer or server: they call their Loft and stay
//! connected, are known to it by a key, run as a service, put newer ones in their own place, say how their system does,
//! and under which terms the work of others in them is.

pub mod call;
pub mod files;
pub mod key;
pub mod licenses;
pub mod loft;
pub mod problem;
pub mod service;
pub mod update;
pub mod vitals;
