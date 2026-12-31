use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

use plist::{Dictionary, Value, plist};

use super::{Service, tool};
use crate::files::{gone, text_of};
use crate::problem::{Problem, Result};

/// So long launchd may take to be done with the one before. It says that it is before that.
const ENDS: Duration = Duration::from_secs(10);

fn file(service: &Service) -> Result<PathBuf> {
    let home = std::env::home_dir().ok_or_else(|| Problem::said("This user has no home folder"))?;
    Ok(home
        .join("Library/LaunchAgents")
        .join(format!("{}.plist", service.name)))
}

fn user() -> String {
    format!("gui/{}", rustix::process::getuid().as_raw())
}

/// Without a type macOS holds a service back, and what agents run in it with that: a loop took four times as long as in a
/// terminal.
fn written(service: &Service) -> Result<Vec<u8>> {
    let text = |path: &Path| path.display().to_string();
    let words = std::iter::once(text(&service.program)).chain(service.args.iter().map(ToString::to_string));
    let environment: Dictionary = service
        .environment
        .iter()
        .map(|(name, value)| (name.clone(), Value::from(value.clone())))
        .collect();
    let agent = plist!({
        "Label": service.name.clone(),
        "ProgramArguments": Value::Array(words.map(Value::from).collect()),
        "EnvironmentVariables": environment,
        "RunAtLoad": true,
        "KeepAlive": true,
        "AbandonProcessGroup": true,
        "ThrottleInterval": 2,
        "ExitTimeOut": 60,
        "ProcessType": "Interactive",
        "Nice": if service.gives_way { 10 } else { 0 },
        "StandardErrorPath": text(&service.log),
    });
    let mut all = Vec::new();
    agent
        .to_writer_xml(&mut all)
        .map_err(|error| Problem::said(error.to_string()))?;
    Ok(all)
}

/// Whether a file of launchd is there for this program.
fn starts(file: &str, program: &Path) -> bool {
    Value::from_reader_xml(file.as_bytes()).is_ok_and(|all| {
        let started = all
            .as_dictionary()
            .and_then(|all| all.get("ProgramArguments")?.as_array());
        let started = started.and_then(|all| all.first()?.as_string());
        started == Some(&program.display().to_string())
    })
}

pub fn is_there(service: &Service) -> Result<bool> {
    let text = text_of(&file(service)?)?;
    Ok(text.is_some_and(|text| starts(&text, &service.program)))
}

pub fn install(service: &Service) -> Result<()> {
    let file = file(service)?;
    let text = written(service)?;
    if let Some(folder) = file.parent() {
        std::fs::create_dir_all(folder).map_err(|error| Problem::at(folder, error))?;
    }
    std::fs::write(&file, text).map_err(|error| Problem::at(&file, error))?;
    // It may be there from before. If it is not, there is nothing to end.
    let _ = end(service);
    let since = Instant::now();
    loop {
        let begun = tool(Command::new("/bin/launchctl").arg("bootstrap").arg(user()).arg(&file));
        if begun.is_ok() || since.elapsed() > ENDS {
            return begun;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

pub fn remove(service: &Service) -> Result<()> {
    let file = file(service)?;
    gone(std::fs::remove_file(&file)).map_err(|error| Problem::at(&file, error))?;
    end(service)
}

fn end(service: &Service) -> Result<()> {
    tool(Command::new("/bin/launchctl").args(["bootout", &format!("{}/{}", user(), service.name)]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_its_own_service_whatever_its_folder_is_called() {
        let service = Service {
            title: "Loft Link",
            name: "loft.link".into(),
            program: "/Users/kim/R&D <1>/bin/loft".into(),
            args: &["run"],
            environment: vec![("LOFT_HOME".into(), "/Users/kim/R&D <1>".into())],
            gives_way: false,
            log: "/Users/kim/R&D <1>/run/log".into(),
        };
        let file = String::from_utf8(written(&service).unwrap()).unwrap();
        assert!(starts(&file, &service.program));
        assert!(!starts(&file, Path::new("/Users/kim/bin/loft")));
        assert!(!starts("", &service.program));
    }
}
