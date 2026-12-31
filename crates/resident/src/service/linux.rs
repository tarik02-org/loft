use std::fmt::Write;
use std::path::PathBuf;
use std::process::Command;

use super::{Service, tool};
use crate::files::{gone, text_of};
use crate::problem::{Problem, Result};

fn unit(service: &Service) -> String {
    format!("{}.service", service.name)
}

fn file(service: &Service) -> Result<PathBuf> {
    let config = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute());
    let config = config.or_else(|| std::env::home_dir().map(|home| home.join(".config")));
    let config = config.ok_or_else(|| Problem::said("This user has no home folder"))?;
    Ok(config.join("systemd/user").join(unit(service)))
}

fn systemctl(args: &[&str]) -> Result<()> {
    tool(Command::new("systemctl").arg("--user").args(args))
}

/// As systemd wants a word that may have spaces, and with `%` as itself.
fn quoted(text: &str) -> String {
    let text = text.replace('\\', "\\\\").replace('"', "\\\"");
    format!("\"{}\"", text.replace('%', "%%"))
}

fn start_line(service: &Service) -> String {
    // There `$` stands for a variable.
    let program = quoted(&service.program.display().to_string()).replace('$', "$$");
    format!("ExecStart={program} {}", service.args.join(" "))
}

pub fn is_there(service: &Service) -> Result<bool> {
    let text = text_of(&file(service)?)?;
    Ok(text.is_some_and(|text| text.lines().any(|line| line == start_line(service))))
}

pub fn install(service: &Service) -> Result<()> {
    let (file, unit) = (file(service)?, unit(service));
    let mut environment = String::new();
    for (name, value) in &service.environment {
        let _ = writeln!(environment, "Environment={}", quoted(&format!("{name}={value}")));
    }
    // Of a restart, only this process is to end, and not what it has started.
    let text = format!(
        "[Unit]\nDescription={}\n\n[Service]\n{}\n{environment}Restart=always\nRestartSec=1\nKillMode=process\n\n[Install]\nWantedBy=default.target\n",
        service.title,
        start_line(service),
    );
    if let Some(folder) = file.parent() {
        std::fs::create_dir_all(folder).map_err(|error| Problem::at(folder, error))?;
    }
    std::fs::write(&file, text).map_err(|error| Problem::at(&file, error))?;
    systemctl(&["daemon-reload"])?;
    systemctl(&["enable", &unit])?;
    systemctl(&["restart", &unit])?;
    if tool(Command::new("loginctl").arg("enable-linger")).is_err() {
        eprintln!(
            "It only runs while you're signed in to this computer. To keep it running, use: sudo loginctl enable-linger $USER"
        );
    }
    Ok(())
}

pub fn remove(service: &Service) -> Result<()> {
    let (file, unit) = (file(service)?, unit(service));
    systemctl(&["disable", &unit])?;
    gone(std::fs::remove_file(&file)).map_err(|error| Problem::at(&file, error))?;
    systemctl(&["--no-block", "stop", &unit])?;
    systemctl(&["daemon-reload"])
}
