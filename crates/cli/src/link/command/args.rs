use std::path::PathBuf;

use clap::{Args, Subcommand, ValueHint};

use crate::link::config::{Network, Rules};

#[derive(Subcommand)]
pub enum What {
    /// Connect this computer to your Loft
    Connect(Connect),
    /// Show what agents may do here, and what is running
    Status(Status),
    /// Allow agents to work in a folder, or to reach a site
    Allow(Allow),
    /// Stop allowing a folder, a file or a site
    Deny(Deny),
    /// Choose what agents can reach: no sites, only allowed ones, or all
    Network(Reach),
    /// Stop agents from starting anything here. Running commands continue
    Pause,
    /// Let agents work here again
    Resume,
    /// Stop all running commands, and pause
    Stop,
    /// Disconnect this computer and stop all running commands. Your folders stay
    Remove(Remove),
    /// Run Loft Link in this terminal instead of as a service
    Run {
        /// It is the service, and nobody sees what it says
        #[arg(long, hide = true)]
        service: bool,
    },
    /// Set all rules at once, for programs
    #[command(hide = true)]
    Rules(SetRules),
    /// Have agents read a file or a folder that somebody dropped into a conversation, for programs
    #[command(hide = true)]
    Give(Give),
    /// Take that away again, for programs
    #[command(hide = true)]
    TakeBack(TakeBack),
    /// Say what rules a folder begins with as somebody chooses it, for programs
    #[command(hide = true)]
    Chosen(Chosen),
    /// Say whether others could be on the way to a Loft, for programs
    #[command(hide = true)]
    Way(Way),
    /// What stands at the entrance of the sandbox
    #[command(hide = true)]
    Door { about: String },
    /// Has a command run that is to leave nothing
    #[cfg(unix)]
    #[command(hide = true)]
    Traceless {
        at: PathBuf,
        #[arg(last = true, required = true)]
        line: Vec<String>,
    },
    /// Runs it, as the first in its sandbox
    #[cfg(target_os = "macos")]
    #[command(hide = true)]
    Within {
        #[arg(last = true, required = true)]
        line: Vec<String>,
    },
}

#[derive(Args)]
pub struct Connect {
    /// The address of your Loft server, such as loft.example.com
    #[arg(value_hint = ValueHint::Url)]
    pub(super) address: String,
    /// The name of this computer in Loft. Default: its own name
    #[arg(long)]
    pub(super) name: Option<String>,
    /// Don't install the service. Start Loft Link yourself with: loft link run
    #[arg(long, conflicts_with = "json")]
    pub(super) no_service: bool,
    /// The code from the command that Loft shows, which identifies this computer
    #[arg(long, value_name = "WORD")]
    pub(super) invitation: Option<String>,
    /// The key hash of a server without a certificate, from the command that Loft shows. Only that server is trusted
    #[arg(long, value_name = "HASH")]
    pub(super) pin: Option<String>,
    /// Connect even though anyone on the network path could run commands on this computer
    #[arg(long)]
    pub(super) without_https: bool,
    /// All rules at once, in the format of status --json
    #[arg(long, value_name = "JSON", value_parser = rules_in)]
    pub(super) rules: Option<Rules>,
    #[command(flatten)]
    pub(super) may: MayEnd,
    /// Print lines of JSON, for programs
    #[arg(long)]
    pub(super) json: bool,
}

#[derive(Args)]
pub struct Status {
    /// Print a line of JSON, for programs
    #[arg(long)]
    pub(super) json: bool,
}

#[derive(Args)]
pub struct Allow {
    /// A folder, or a site such as github.com or *.npmjs.org
    #[arg(value_name = "FOLDER|SITE", value_hint = ValueHint::DirPath)]
    pub(super) what: String,
    /// Allow reading only
    #[arg(long)]
    pub(super) read: bool,
    #[command(flatten)]
    pub(super) may: MayEnd,
}

#[derive(Args)]
pub struct Deny {
    /// A folder, a file or a site
    #[arg(value_name = "PATH|SITE", value_hint = ValueHint::AnyPath)]
    pub(super) what: String,
    #[command(flatten)]
    pub(super) may: MayEnd,
}

#[derive(Args)]
pub struct Reach {
    #[arg(value_name = "off|list|on")]
    pub(super) network: Network,
    #[command(flatten)]
    pub(super) may: MayEnd,
}

#[derive(Args)]
pub struct Remove {
    /// Print a line of JSON, for programs
    #[arg(long)]
    pub(super) json: bool,
}

#[derive(Args)]
pub struct SetRules {
    /// All rules, as status --json shows them
    #[arg(long, value_name = "JSON", value_parser = rules_in)]
    pub(super) rules: Rules,
    #[command(flatten)]
    pub(super) may: MayEnd,
    /// Answer with a line of JSON
    #[arg(long, required = true)]
    pub(super) json: bool,
}

#[derive(Args)]
pub struct Give {
    pub(super) path: PathBuf,
    /// Answer with a line of JSON
    #[arg(long, required = true)]
    pub(super) json: bool,
}

#[derive(Args)]
pub struct TakeBack {
    pub(super) path: PathBuf,
    #[command(flatten)]
    pub(super) may: MayEnd,
    /// Answer with a line of JSON
    #[arg(long, required = true)]
    pub(super) json: bool,
}

#[derive(Args)]
pub struct Chosen {
    pub(super) path: PathBuf,
    /// Answer with a line of JSON
    #[arg(long, required = true)]
    pub(super) json: bool,
}

#[derive(Args)]
pub struct Way {
    pub(super) address: String,
    /// Answer with a line of JSON
    #[arg(long, required = true)]
    pub(super) json: bool,
}

#[derive(Args)]
pub struct MayEnd {
    /// Stop running commands that this affects, without asking
    #[arg(long = "yes")]
    pub(super) end: bool,
}

fn rules_in(text: &str) -> serde_json::Result<Rules> {
    serde_json::from_str(text)
}
