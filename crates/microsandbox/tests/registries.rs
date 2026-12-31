//! What a person is told of a registry that does not give an image.
// In a workspace, `clippy.toml` allows them only in the tests themselves, and not in what helps those.
#![allow(clippy::unwrap_used)]

use loft_microsandbox::library::not_given;
use loft_microsandbox::protocol::{NewMachine, Reason, RegistryAccess};
use loft_rpc::Secret;
use oci_client::errors::{OciDistributionError, OciEnvelope};

const TOKEN: &str = "ghp_nobody_may_see_this";

fn machine(access: Option<RegistryAccess>) -> NewMachine {
    let image = "ghcr.io/kim/tools:1".into();
    NewMachine {
        id: "one".parse().unwrap(),
        image,
        access,
        cpus: 1,
        memory_mb: 512,
        disk_mb: None,
        idle_seconds: 90,
    }
}

fn by_kim() -> NewMachine {
    machine(Some(RegistryAccess {
        user: "kim".into(),
        token: Secret(TOKEN.into()),
    }))
}

fn status(code: u16) -> OciDistributionError {
    OciDistributionError::ServerError {
        code,
        url: "https://ghcr.io".into(),
        message: TOKEN.into(),
    }
}

fn envelope(code: &str) -> OciDistributionError {
    let text = format!(r#"{{"errors":[{{"code":"{code}","message":"{TOKEN}","detail":null}}]}}"#);
    let envelope: OciEnvelope = serde_json::from_str(&text).unwrap();
    OciDistributionError::RegistryError {
        envelope,
        url: "https://ghcr.io".into(),
    }
}

#[test]
fn a_refusal_is_told_apart_from_an_image_that_is_not_there() {
    let refusals = [
        OciDistributionError::UnauthorizedError {
            url: "https://ghcr.io".into(),
        },
        OciDistributionError::AuthenticationFailure(TOKEN.into()),
        status(401),
        status(403),
        envelope("UNAUTHORIZED"),
        envelope("DENIED"),
    ];
    for error in refusals {
        assert_eq!(not_given(&error, &machine(None)).reason, Reason::Denied, "{error}");
        let problem = not_given(&error, &by_kim());
        assert_eq!(problem.reason, Reason::Denied);
        assert_eq!(
            problem.detail,
            "The registry doesn't let kim download ghcr.io/kim/tools:1"
        );
    }
    let absent = [status(404), envelope("MANIFEST_UNKNOWN"), envelope("NAME_UNKNOWN")];
    for error in absent {
        let problem = not_given(&error, &by_kim());
        assert_eq!(
            (problem.reason, problem.detail.as_str()),
            (Reason::Refused, "The image ghcr.io/kim/tools:1 doesn't exist")
        );
    }
    for error in [status(503), envelope("TOOMANYREQUESTS")] {
        assert_eq!(not_given(&error, &by_kim()).reason, Reason::Unavailable);
    }
}

#[test]
fn the_token_is_in_nothing_that_is_said() {
    assert!(!format!("{:?}", by_kim()).contains(TOKEN));
    for error in [
        status(401),
        status(404),
        status(503),
        envelope("DENIED"),
        envelope("UNKNOWN"),
    ] {
        assert!(!format!("{:?}", not_given(&error, &by_kim())).contains(TOKEN));
    }
}
