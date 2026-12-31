//! Signing in and out, against a Loft that is made up.
// In a workspace, `clippy.toml` allows them only in the tests themselves, and not in what helps those.
#![allow(clippy::expect_used, clippy::panic, clippy::unwrap_used)]

use std::collections::HashMap;
use std::io::Read;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use portable_pty::{CommandBuilder, PtySize, native_pty_system};
use serde_json::{Value, json};
use tempfile::TempDir;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::process::{Child, Command};

type Form = HashMap<String, String>;

/// What a person has done in Loft, and what it has given out.
#[derive(Default)]
struct State {
    is_let_in: bool,
    is_refused: bool,
    /// How often it gave tokens: the last ones are good, and no others.
    given: u32,
    is_over: bool,
    lasts: u64,
    asked: Vec<(String, Form)>,
}

struct Loft {
    address: String,
    state: Arc<Mutex<State>>,
}

fn form_of(text: &str) -> Form {
    oauth2::url::form_urlencoded::parse(text.as_bytes())
        .into_owned()
        .collect()
}

/// A request as `POST /path`, its token and its body.
async fn heard(one: &mut TcpStream) -> Option<(String, String, String)> {
    let mut all = Vec::new();
    loop {
        if one.read_buf(&mut all).await.ok()? == 0 {
            return None;
        }
        let text = String::from_utf8_lossy(&all).into_owned();
        let Some((head, body)) = text.split_once("\r\n\r\n") else {
            continue;
        };
        let header = |name: &str| {
            head.lines()
                .filter_map(|line| line.split_once(": "))
                .find(|(known, _)| known.eq_ignore_ascii_case(name))
                .map(|(_, value)| value.to_owned())
        };
        let length: usize = header("content-length").map_or(0, |one| one.parse().unwrap());
        if body.len() >= length {
            let asked = head.lines().next()?.rsplit_once(' ')?.0.to_owned();
            return Some((asked, header("authorization").unwrap_or_default(), body.to_owned()));
        }
    }
}

impl State {
    fn tokens(&mut self) -> (u16, Value) {
        self.given += 1;
        let access = format!("access-{}", self.given);
        let refresh = format!("refresh-{}", self.given);
        let body = json!({
            "access_token": access, "refresh_token": refresh, "token_type": "Bearer", "expires_in": self.lasts,
        });
        (200, body)
    }

    fn answer(&mut self, asked: &str, bearer: &str, body: &str) -> (u16, Value) {
        let form = form_of(body);
        self.asked.push((asked.to_owned(), form.clone()));
        let refused = |error: &str| (400, json!({ "error": error }));
        match asked {
            "POST /oauth/register" => (201, json!({ "client_id": "client-1" })),
            "POST /oauth/device" => (
                200,
                json!({
                    "device_code": "device-1", "user_code": "ABCD-EFGH", "interval": 1, "expires_in": 600,
                    "verification_uri": "http://localhost/?settings=security",
                }),
            ),
            "POST /oauth/token" => match form["grant_type"].as_str() {
                "refresh_token" if self.is_over || form["refresh_token"] != format!("refresh-{}", self.given) => {
                    refused("invalid_grant")
                }
                "urn:ietf:params:oauth:grant-type:device_code" if self.is_refused => refused("access_denied"),
                "urn:ietf:params:oauth:grant-type:device_code" if !self.is_let_in => refused("authorization_pending"),
                _ => self.tokens(),
            },
            "POST /oauth/revoke" => {
                self.is_over = true;
                (200, json!({}))
            }
            "GET /api/cli" if !self.is_over && bearer == format!("Bearer access-{}", self.given) => {
                (200, json!({ "name": "loft on harbour" }))
            }
            _ => (401, json!({})),
        }
    }
}

impl Loft {
    async fn start(lasts: u64) -> Self {
        let listening = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = format!("http://{}", listening.local_addr().unwrap());
        let state = Arc::new(Mutex::new(State {
            lasts,
            ..State::default()
        }));
        let own = state.clone();
        tokio::spawn(async move {
            while let Ok((mut one, _)) = listening.accept().await {
                let state = own.clone();
                tokio::spawn(async move {
                    while let Some((asked, bearer, body)) = heard(&mut one).await {
                        let (status, answer) = state.lock().unwrap().answer(&asked, &bearer, &body);
                        let text = answer.to_string();
                        let answer = format!(
                            "HTTP/1.1 {status} Said\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{text}",
                            text.len()
                        );
                        if one.write_all(answer.as_bytes()).await.is_err() {
                            break;
                        }
                    }
                });
            }
        });
        Self { address, state }
    }

    fn asked(&self, what: &str) -> Vec<Form> {
        let state = self.state.lock().unwrap();
        let of_it = state.asked.iter().filter(|(asked, _)| asked == what);
        of_it.map(|(_, form)| form.clone()).collect()
    }
}

/// A computer whose system keeps no secrets: there is none that could be asked.
struct Computer {
    folder: TempDir,
}

impl Computer {
    fn new() -> Self {
        Self {
            folder: tempfile::tempdir().unwrap(),
        }
    }

    fn kept(&self) -> PathBuf {
        self.folder.path().join("own/login.json")
    }

    fn command(&self, words: &[&str]) -> Command {
        let mut command = Command::new(env!("CARGO_BIN_EXE_loft"));
        command
            .args(words)
            .env("LOFT_HOME", self.folder.path().join("own"))
            .env("HOME", self.folder.path())
            .env_remove("DBUS_SESSION_BUS_ADDRESS")
            .env_remove("DISPLAY")
            .env_remove("WAYLAND_DISPLAY")
            .env_remove("XDG_RUNTIME_DIR")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        command
    }

    /// Whether it went well, and all that it said.
    async fn says(&self, words: &[&str]) -> (bool, String) {
        ended(self.command(words).spawn().unwrap()).await
    }

    async fn is_signed_in(&self) -> Value {
        let (_, said) = self.says(&["status", "--json"]).await;
        serde_json::from_str::<Value>(&said).unwrap()["login"].clone()
    }

    async fn signed_in(&self, loft: &Loft) {
        loft.state.lock().unwrap().is_let_in = true;
        let (is_done, said) = self.says(&["login", &loft.address, "--code"]).await;
        assert!(is_done, "{said}");
    }
}

async fn ended(child: Child) -> (bool, String) {
    let done = tokio::time::timeout(Duration::from_secs(20), child.wait_with_output())
        .await
        .expect("it ends")
        .unwrap();
    let said = [done.stdout, done.stderr].concat();
    (done.status.success(), String::from_utf8(said).unwrap())
}

#[tokio::test]
async fn signs_in_by_a_code_and_out_again_also_in_loft() {
    let (loft, computer) = (Loft::start(3600).await, Computer::new());
    let (_, said) = computer.says(&["status"]).await;
    assert!(said.contains("You aren't signed in"), "{said}");

    let signing_in = computer.command(&["login", &loft.address, "--code"]).spawn().unwrap();
    while loft.asked("POST /oauth/token").is_empty() {
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert!(!computer.kept().exists());
    loft.state.lock().unwrap().is_let_in = true;
    let (is_done, said) = ended(signing_in).await;
    assert!(is_done && said.contains("ABCD-EFGH"), "{said}");
    assert!(
        said.contains("“loft on harbour”") && said.contains("which only you can read"),
        "{said}"
    );
    assert_eq!(
        loft.asked("POST /oauth/device")[0]["resource"],
        format!("{}/api/cli", loft.address)
    );
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(computer.kept()).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);
    }
    assert_eq!(
        computer.is_signed_in().await,
        json!({ "address": loft.address, "name": "loft on harbour", "kept": "file", "trouble": null })
    );

    let (is_done, _) = computer.says(&["logout"]).await;
    assert!(is_done && !computer.kept().exists());
    assert_eq!(loft.asked("POST /oauth/revoke")[0]["token"], "refresh-1");
    assert_eq!(computer.is_signed_in().await, Value::Null);
}

#[tokio::test]
async fn keeps_nothing_when_somebody_says_no() {
    let (loft, computer) = (Loft::start(3600).await, Computer::new());
    loft.state.lock().unwrap().is_refused = true;
    let (is_done, said) = computer.says(&["login", &loft.address, "--code"]).await;
    assert!(!is_done && said.contains("was declined"), "{said}");
    assert!(!computer.kept().exists());
}

#[tokio::test]
async fn renews_what_it_has_once_for_many_and_forgets_it_when_it_was_ended_in_loft() {
    // Each token is over at once.
    let (loft, computer) = (Loft::start(0).await, Computer::new());
    computer.signed_in(&loft).await;
    // One that brings a token again that was renewed is taken for a thief.
    let all = tokio::join!(
        computer.is_signed_in(),
        computer.is_signed_in(),
        computer.is_signed_in(),
        computer.is_signed_in()
    );
    for one in [all.0, all.1, all.2, all.3] {
        assert_eq!(one["trouble"], Value::Null, "{one}");
        assert_eq!(one["name"], "loft on harbour");
    }
    assert_eq!(loft.state.lock().unwrap().given, 5);

    loft.state.lock().unwrap().is_over = true;
    let (_, said) = computer.says(&["status"]).await;
    assert!(said.contains("You're no longer signed in"), "{said}");
    assert!(!computer.kept().exists());
}

#[tokio::test]
async fn is_signed_in_to_one_loft_at_a_time_and_says_when_that_is_away() {
    let (loft, other, computer) = (Loft::start(3600).await, Loft::start(3600).await, Computer::new());
    computer.signed_in(&loft).await;
    let (is_done, said) = computer.says(&["login", &other.address, "--code"]).await;
    assert!(!is_done && said.contains("Sign out first"), "{said}");
    assert!(other.asked("POST /oauth/register").is_empty());

    let nobody = std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap();
    let text = std::fs::read_to_string(computer.kept()).unwrap();
    let gone = format!("http://{nobody}");
    std::fs::write(computer.kept(), text.replace(&loft.address, &gone)).unwrap();
    let shown = computer.is_signed_in().await;
    assert!(
        shown["trouble"].as_str().unwrap().contains("isn't responding"),
        "{shown}"
    );
    let (is_done, said) = computer.says(&["logout"]).await;
    assert!(!is_done && said.contains("Remove “loft on harbour” there"), "{said}");
    assert!(!computer.kept().exists());
}

#[tokio::test]
async fn goes_to_a_loft_without_https_only_if_somebody_says_so() {
    let computer = Computer::new();
    // Of examples, so nothing is there.
    let (is_done, said) = computer.says(&["login", "http://192.0.2.7:4400", "--code"]).await;
    assert!(!is_done && said.contains("--without-https"), "{said}");
}

/// The page that the program opens is written down by what stands for a browser here. Only Linux lets one be named.
#[cfg(target_os = "linux")]
#[tokio::test]
async fn signs_in_by_the_browser_and_takes_no_other_answer_than_that_of_this_sign_in() {
    use std::os::unix::fs::PermissionsExt;

    let (loft, computer) = (Loft::start(3600).await, Computer::new());
    let root = computer.folder.path();
    let (bin, opened) = (root.join("bin"), root.join("opened"));
    std::fs::create_dir(&bin).unwrap();
    let script = format!(
        "#!/bin/sh\necho \"$1\" > '{0}.new' && mv '{0}.new' '{0}'\n",
        opened.display()
    );
    std::fs::write(bin.join("xdg-open"), script).unwrap();
    std::fs::set_permissions(bin.join("xdg-open"), std::fs::Permissions::from_mode(0o755)).unwrap();
    let signing_in = computer
        .command(&["login", &loft.address])
        .env("DISPLAY", ":9")
        .env("PATH", format!("{}:/usr/bin:/bin", bin.display()))
        .env_remove("SSH_CONNECTION")
        .spawn()
        .unwrap();
    let page = tokio::time::timeout(Duration::from_secs(20), async {
        loop {
            if let Ok(text) = std::fs::read_to_string(&opened) {
                break text;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("a page is opened");
    let (at, query) = page.trim().split_once('?').unwrap();
    assert_eq!(at, format!("{}/authorize", loft.address));
    let query = form_of(query);
    assert_eq!(query["code_challenge_method"], "S256");

    let _ = loft_resident::loft::crypto().install_default();
    let come = async |change: &[(&str, &str)]| {
        let mut said = Form::from([
            ("code".into(), "code-1".into()),
            ("state".into(), query["state"].clone()),
            ("iss".into(), loft.address.clone()),
        ]);
        said.extend(change.iter().map(|(name, value)| ((*name).into(), (*value).into())));
        let mut back = oauth2::url::Url::parse(&query["redirect_uri"]).unwrap();
        back.query_pairs_mut().extend_pairs(&said);
        reqwest::get(back).await.unwrap().status().as_u16()
    };
    assert_eq!(come(&[("state", "another")]).await, 404);
    assert_eq!(come(&[("iss", "https://evil.example")]).await, 404);
    assert!(loft.asked("POST /oauth/token").is_empty());
    assert_eq!(come(&[]).await, 200);
    let (is_done, said) = ended(signing_in).await;
    assert!(is_done, "{said}");
    let asked = &loft.asked("POST /oauth/token")[0];
    assert_eq!(asked["code"], "code-1");
    assert!(asked["code_verifier"].len() >= 43);
    assert_eq!(computer.is_signed_in().await["name"], "loft on harbour");
}

/// All that it shows at a terminal.
fn shown_at_terminal(computer: &Computer, words: &[&str], variables: &[(&str, &str)]) -> String {
    let pair = native_pty_system().openpty(PtySize::default()).unwrap();
    let mut command = CommandBuilder::new(env!("CARGO_BIN_EXE_loft"));
    command.args(words);
    command.env("LOFT_HOME", computer.folder.path().join("own"));
    command.env("HOME", computer.folder.path());
    command.env("TERM", "xterm-256color");
    command.env_remove("NO_COLOR");
    // On CI colors are shown at a dumb terminal, too.
    command.env_remove("CI");
    for (name, value) in variables {
        command.env(name, value);
    }
    let mut child = pair.slave.spawn_command(command).unwrap();
    drop(pair.slave);
    let mut reading = pair.master.try_clone_reader().unwrap();
    let mut all = Vec::new();
    // Linux says that the other end is gone where others say that it is all.
    let _ = reading.read_to_end(&mut all);
    child.wait().unwrap();
    String::from_utf8(all).unwrap().replace('\r', "")
}

#[tokio::test]
async fn has_colors_only_for_a_person_at_a_terminal() {
    let computer = Computer::new();
    let (_, piped) = computer.says(&["status"]).await;
    let command = "\u{1b}[1m\u{1b}[36mloft login <address of your Loft>\u{1b}[0m";
    let shown = shown_at_terminal(&computer, &["status"], &[]);
    assert!(shown.contains(command) && shown.contains('○'), "{shown}");
    let wrong = shown_at_terminal(&computer, &["ssh"], &[]);
    assert!(wrong.contains("error:") && wrong.contains(command), "{wrong}");
    assert!(shown_at_terminal(&computer, &["--help"], &[]).contains("\u{1b}[36m"));
    for plain in [("NO_COLOR", "1"), ("TERM", "dumb")] {
        assert_eq!(shown_at_terminal(&computer, &["status"], &[plain]), piped);
    }
    assert!(!piped.contains('\u{1b}') && !piped.contains('○'), "{piped}");
    let program = shown_at_terminal(&computer, &["status", "--json"], &[]);
    assert!(!program.contains('\u{1b}'), "{program}");
}
