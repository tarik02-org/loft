//! What sandboxes reach, on a server as on somebody's own computer. That microsandbox goes by it is tried by hand in
//! `out_of_reach.rs`.
#![allow(clippy::unwrap_used)]

use loft_microsandbox::library::network;
use serde_json::{Value, json};

#[test]
fn is_the_internet_and_neither_the_computer_nor_the_network_that_it_is_in() {
    let policy = serde_json::to_value(network()).unwrap();
    assert_eq!(policy["default_egress"], json!("deny"));
    let allowed: Vec<&Value> = policy["rules"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|rule| rule["action"] == json!("allow"))
        .collect();
    let [names, public] = allowed[..] else {
        panic!("{allowed:?}")
    };
    // The gateway is the computer itself. It answers for names there, and nothing else.
    assert_eq!(
        (&names["destination"], &names["ports"]),
        (&json!({ "group": "host" }), &json!([{ "start": 53, "end": 53 }]))
    );
    assert_eq!(public["destination"], json!({ "group": "public" }));
}
