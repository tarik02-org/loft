use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::Command;

use super::{Service, tool};
use crate::problem::{Problem, Result};

/// `CREATE_NO_WINDOW`: with a console of its own, which nobody sees.
const NO_WINDOW: u32 = 0x0800_0000;

/// A tool of Windows, and not one of that name that is somewhere in `PATH`. It does not start in the console of a task that
/// somebody has ended, as that is gone while the program goes on.
fn schtasks() -> Command {
    let windows = std::env::var_os("SystemRoot").map_or_else(|| "C:\\Windows".into(), PathBuf::from);
    let mut command = Command::new(windows.join("System32").join("schtasks.exe"));
    command.creation_flags(NO_WINDOW);
    command
}

fn plain(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

/// `conhost --headless` has a program run without a window. The task begins it when its user signs in, and looks each
/// minute whether it is there, as Windows starts none again that has ended.
fn written(service: &Service, user: &str) -> String {
    let set: String = service
        .environment
        .iter()
        .map(|(name, value)| format!("set \"{name}={value}\"&& "))
        .collect();
    let program = service.program.display();
    let words = service.args.join(" ");
    let arguments = plain(&format!("--headless cmd.exe /d /s /c \"{set}\"{program}\" {words}\""));
    let (title, user) = (plain(service.title), plain(user));
    // Below normal, for the processor and for the disk, and so is all that it starts.
    let priority = if service.gives_way { 7 } else { 5 };
    format!(
        r#"<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>{title}</Description></RegistrationInfo>
  <Triggers>
    <LogonTrigger><UserId>{user}</UserId><Repetition><Interval>PT1M</Interval></Repetition></LogonTrigger>
    <RegistrationTrigger><Repetition><Interval>PT1M</Interval></Repetition></RegistrationTrigger>
  </Triggers>
  <Principals><Principal id="Author"><UserId>{user}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>{priority}</Priority>
  </Settings>
  <Actions Context="Author"><Exec><Command>conhost.exe</Command><Arguments>{arguments}</Arguments></Exec></Actions>
</Task>
"#
    )
}

pub fn is_there(service: &Service) -> Result<bool> {
    let done = schtasks().args(["/Query", "/XML", "/TN", &service.name]).output()?;
    let program = plain(&service.program.display().to_string());
    Ok(done.status.success() && String::from_utf8_lossy(&done.stdout).contains(&program))
}

pub fn install(service: &Service) -> Result<()> {
    let of = |name: &str| std::env::var(name).map_err(|_| Problem::said(format!("Windows doesn't set {name}")));
    let text = written(service, &format!("{}\\{}", of("USERDOMAIN")?, of("USERNAME")?));
    // It reads no other form of letters.
    let bytes: Vec<u8> = std::iter::once(0xfeff)
        .chain(text.encode_utf16())
        .flat_map(u16::to_le_bytes)
        .collect();
    let file = service.log.with_extension("task");
    std::fs::write(&file, bytes).map_err(|error| Problem::at(&file, error))?;
    // One that runs from before is of the program before.
    let _ = tool(schtasks().args(["/End", "/TN", &service.name]));
    let made = tool(
        schtasks()
            .args(["/Create", "/F", "/TN", &service.name, "/XML"])
            .arg(&file),
    );
    let _ = std::fs::remove_file(&file);
    made?;
    tool(schtasks().args(["/Run", "/TN", &service.name]))
}

/// The one that runs ends by itself, as it is what has this done.
pub fn remove(service: &Service) -> Result<()> {
    tool(schtasks().args(["/Delete", "/F", "/TN", &service.name]))
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::*;

    #[test]
    fn says_what_is_started_without_a_window() {
        let service = Service {
            title: "Loft & Link",
            name: "loft-link".into(),
            program: Path::new(r"C:\Users\Kim B\.loft\bin\loft.exe").into(),
            args: &["run"],
            environment: vec![("LOFT_HOME".into(), r"C:\Users\Kim B\.loft".into())],
            gives_way: true,
            log: Path::new(r"C:\log").into(),
        };
        let text = written(&service, r"PC\kim");
        assert!(text.contains(
            r"--headless cmd.exe /d /s /c &quot;set &quot;LOFT_HOME=C:\Users\Kim B\.loft&quot;&amp;&amp; &quot;C:\Users\Kim B\.loft\bin\loft.exe&quot; run&quot;"
        ));
        assert!(text.contains("<Description>Loft &amp; Link</Description>"));
        assert!(text.contains("<Priority>7</Priority>"));
    }
}
