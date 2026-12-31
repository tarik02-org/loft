//! What a person types behind `loft ssh`, and what `ssh` and Loft start.

use std::io::IsTerminal;
use std::path::PathBuf;
use std::process::Command;

use clap::{Args, Subcommand, ValueHint};
use loft_resident::problem::{Problem, Result};

use crate::command::print;
use crate::look::say_problem;
use crate::program::Program;
use crate::ssh::config::{ENDING, remove, set_up, write};
use crate::ssh::line::{lead, names};
use crate::ssh::{copy, server};

#[derive(Args)]
#[command(args_conflicts_with_subcommands = true, disable_help_subcommand = true)]
pub struct Ssh {
    #[command(subcommand)]
    what: Option<What>,
    /// The environment. Leave it out to list the ones you can use
    name: Option<String>,
    /// The command to run there instead of a shell
    #[arg(last = true)]
    command: Vec<String>,
}

#[derive(Subcommand)]
enum What {
    /// Make your environments available to ssh, scp and editors as <name>.loft
    Setup {
        /// Undo this
        #[arg(long)]
        remove: bool,
        /// The file to put the line into, if not ~/.ssh/config. It has to be included there, such as ~/.ssh/config.d/50-loft
        #[arg(long, value_name = "FILE", value_hint = ValueHint::FilePath)]
        config: Option<PathBuf>,
    },
    /// Be the connection to an environment, for ssh
    #[command(hide = true)]
    Lead { host: String },
    /// Be the server in an environment, for Loft
    #[command(hide = true)]
    Serve {
        /// Only say whether this program is that one, by its SHA-256, and clear away those that nobody uses
        #[arg(long)]
        check: Option<String>,
    },
    /// Be the shell of the person, apart from the server
    #[cfg(unix)]
    #[command(hide = true)]
    Begin {
        #[arg(long)]
        line: Option<String>,
    },
}

pub async fn done_as_asked(asks: Ssh) -> Result<()> {
    match asks.what {
        Some(What::Serve { check: Some(sha256) }) => copy::check(&sha256),
        Some(What::Serve { check: None }) => leave(server::serve().await),
        #[cfg(unix)]
        Some(What::Begin { line }) => Err(crate::ssh::runs::begin(line)),
        Some(What::Lead { host }) => {
            let name = host.strip_suffix(ENDING).unwrap_or(&host);
            leave(lead(&Program::find()?, name).await)
        }
        Some(What::Setup { remove: false, config }) => set_up(&Program::find()?, config),
        Some(What::Setup { remove: true, config }) => remove(&Program::find()?, config),
        None => match asks.name {
            Some(name) => enter(&Program::find()?, &name, &asks.command),
            None => list(&Program::find()?).await,
        },
    }
}

/// At once: a program that reads its stdin would wait for more of that before it ends.
fn leave(done: Result<()>) -> ! {
    let code = match done {
        Ok(()) => 0,
        Err(problem) => {
            say_problem(&problem);
            1
        }
    };
    std::process::exit(code)
}

async fn list(program: &Program) -> Result<()> {
    let names = names(program).await?;
    print(&if names.is_empty() {
        "You have no environments you can open".into()
    } else {
        names.join("\n")
    })
}

/// By the `ssh` of this computer, which has all that a terminal needs.
fn enter(program: &Program, name: &str, line: &[String]) -> Result<()> {
    write(program)?;
    let name = name.strip_suffix(ENDING).unwrap_or(name);
    let mut ssh = Command::new("ssh");
    ssh.arg("-F").arg(program.ssh_config());
    // As a person expects of a program that needs one, such as an editor.
    if !line.is_empty() && std::io::stdin().is_terminal() && std::io::stdout().is_terminal() {
        ssh.arg("-t");
    }
    ssh.arg(format!("{name}{ENDING}")).args(line);
    let status = ssh
        .status()
        .map_err(|error| Problem::said(format!("Couldn't start ssh: {error}")))?;
    std::process::exit(status.code().unwrap_or(255));
}
