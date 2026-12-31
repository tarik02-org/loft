//! What a person types to sign in and out.

use std::collections::HashMap;
use std::fs::File;
use std::time::Duration;

use clap::{Args, ValueHint};
use loft_resident::loft::Loft;
use loft_resident::problem::{Problem, Result};
use oauth2::url::Url;
use serde::Serialize;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::time::timeout;

use crate::address::{is_open, server_of};
use crate::command::{print, print_done};
use crate::link;
use crate::login::kept::{Login as Kept, Tokens};
use crate::login::server::{NOWHERE, Page, Renewed, Server};
use crate::look::{Look, Standing};
use crate::program::Program;

#[derive(Args)]
pub struct Login {
    /// The address of your Loft server, such as loft.example.com
    #[arg(value_hint = ValueHint::Url)]
    address: String,
    /// Show a code to confirm in Loft on any device, instead of opening a browser here
    #[arg(long)]
    code: bool,
    /// The key hash of a server without a certificate. Only that server is trusted
    #[arg(long, value_name = "HASH")]
    pin: Option<String>,
    /// Sign in even though anyone on the network path could act as you
    #[arg(long)]
    without_https: bool,
}

/// For programs.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Shown {
    address: String,
    name: String,
    /// `system`, or `file` where the system keeps no secrets.
    kept: &'static str,
    /// Why it is not known whether that is so still.
    trouble: Option<String>,
}

/// As long as Loft waits for an answer to a code.
const WAITS: Duration = Duration::from_secs(600);

pub async fn login(asks: Login) -> Result<()> {
    let program = Program::find()?;
    let address = server_of(&asks.address)?;
    if let Some(known) = Kept::read(&program)? {
        if known.address != address {
            return Err(Problem::said(format!(
                "You're signed in to {}. Sign out first with: loft logout",
                known.address
            )));
        }
        if let Some(known) = signed_in(&program).await? {
            return print_done(&format!("You're already signed in to {address} as “{}”", known.name));
        }
    }
    // The link may have been told of the key.
    let pin = asks.pin.or_else(|| link::pin_of(&program, &address));
    if is_open(&address) && pin.is_none() && !asks.without_https {
        return Err(Problem::said(
            "Without HTTPS, anyone on the network path could act as you in Loft. To sign in anyway, add --without-https",
        ));
    }
    let server = Server::new(Loft { address, pin })?;
    let called = format!("loft on {}", link::system::name());
    let (client, tokens) = if asks.code || !has_browser() {
        by_code(&server, &called).await?
    } else {
        by_browser(&server, &called).await?
    };
    let name = server
        .name_of(&tokens.access)
        .await?
        .ok_or_else(|| Problem::said("Loft has already ended this sign-in"))?;
    let mut kept = Kept::new(server.loft(), client, name);
    kept.keep(&program, tokens)?;
    program.bring()?;
    let look = Look::of_output();
    let signed = told(&kept, &program, look);
    match program.named().as_str() {
        "loft" => print_done(&signed),
        // Where the shell does not find it by its name.
        whole => print_done(&format!("{signed}\n\nRun this program as {}", look.command(whole))),
    }
}

/// Whether a page that is opened here is seen by who types.
fn has_browser() -> bool {
    let is_set = |name| std::env::var_os(name).is_some_and(|value| !value.is_empty());
    let is_shown = cfg!(not(target_os = "linux")) || is_set("DISPLAY") || is_set("WAYLAND_DISPLAY");
    is_shown && !is_set("SSH_CONNECTION")
}

async fn by_code(server: &Server, called: &str) -> Result<(String, Tokens)> {
    let client = server.register(called, NOWHERE).await?;
    let waits = server.wait(&client).await?;
    print(&format!(
        "In Loft, on any device, allow this computer if it shows this code:\n\n  {}\n\nYou find it in Settings → Sign-in: {}\n",
        Look::of_output().strong(waits.user_code().secret()),
        waits.verification_uri().as_str()
    ))?;
    let tokens = server.by_code(&client, &waits).await?;
    Ok((client, tokens))
}

async fn by_browser(server: &Server, called: &str) -> Result<(String, Tokens)> {
    // Only what runs on this computer gets there.
    let listening = TcpListener::bind("127.0.0.1:0").await?;
    let back = format!("http://{}/", listening.local_addr()?);
    let client = server.register(called, &back).await?;
    let page = server.page(&client, back)?;
    if open::that_detached(&page.url).is_err() {
        return by_code(server, called).await;
    }
    print(&format!(
        "Allow this computer in your browser. If it didn't open, go to:\n\n  {}\n",
        page.url
    ))?;
    let (mut browser, code) = timeout(WAITS, come_back(&listening, server, &page))
        .await
        .map_err(|_| Problem::said("The sign-in expired before this computer was allowed"))??;
    let done = server.by_page(&client, page, code).await;
    let words = match &done {
        Ok(_) => "This computer is signed in. You can close this page.",
        Err(_) => "Couldn't sign in this computer. See your terminal for the reason.",
    };
    // Whoever has closed the page already is signed in all the same.
    let _ = say(&mut browser, "200 OK", words).await;
    Ok((client, done?))
}

/// Waits for the browser to come with a code of this sign-in. Whatever else comes by is sent away.
async fn come_back(listening: &TcpListener, server: &Server, page: &Page) -> Result<(TcpStream, String)> {
    loop {
        let (mut browser, _) = listening.accept().await?;
        // Browsers open connections that they may not use.
        let Ok(Some(asked)) = timeout(Duration::from_secs(2), asked_for(&mut browser)).await else {
            continue;
        };
        if let Some(code) = code_in(&asked, page.state.secret(), &server.loft().address) {
            return Ok((browser, code));
        }
        let _ = say(&mut browser, "404 Not Found", "Page not found.").await;
    }
}

/// The path of a request, with what is behind it.
async fn asked_for(browser: &mut TcpStream) -> Option<String> {
    let mut all = Vec::new();
    while all.len() < 16 * 1024 {
        if browser.read_buf(&mut all).await.ok()? == 0 {
            return None;
        }
        let mut headers = [httparse::EMPTY_HEADER; 64];
        let mut request = httparse::Request::new(&mut headers);
        if request.parse(&all).ok()?.is_complete() {
            return request
                .path
                .filter(|_| request.method == Some("GET"))
                .map(str::to_owned);
        }
    }
    None
}

/// The code, if it is of the sign-in that began here, and of this Loft.
fn code_in(asked: &str, state: &str, address: &str) -> Option<String> {
    let url = Url::parse(NOWHERE).ok()?.join(asked).ok()?;
    let mut said: HashMap<_, _> = url.query_pairs().into_owned().collect();
    let is_ours = url.path() == "/"
        && said.get("state").is_some_and(|one| one == state)
        && said.get("iss").is_some_and(|one| one == address);
    is_ours.then(|| said.remove("code")).flatten()
}

async fn say(browser: &mut TcpStream, status: &str, words: &str) -> std::io::Result<()> {
    let answer = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{words}",
        words.len()
    );
    browser.write_all(answer.as_bytes()).await?;
    browser.shutdown().await
}

async fn signed_in(program: &Program) -> Result<Option<Kept>> {
    Ok(session(program).await?.map(|(kept, _)| kept))
}

/// The Loft that somebody is signed in to.
pub fn server(program: &Program) -> Result<Option<Server>> {
    Kept::read(program)?.map(|kept| Server::new(kept.loft())).transpose()
}

/// For what somebody does who has to be signed in.
pub async fn token(program: &Program) -> Result<(Loft, String)> {
    let known = Kept::read(program)?;
    match session(program).await? {
        Some((kept, tokens)) => Ok((kept.loft(), tokens.access)),
        None => Err(Problem::said(match known {
            Some(Kept { address, .. }) => {
                format!("You're no longer signed in. Sign in again with: loft login {address}")
            }
            None => "You aren't signed in. Sign in with: loft login <address of your Loft>".into(),
        })),
    }
}

/// Who is signed in, if Loft says so still. Its tokens are good for a while, and nobody renews them at the same time.
async fn session(program: &Program) -> Result<Option<(Kept, Tokens)>> {
    let Some(_lock) = lock(program)? else {
        return Ok(None);
    };
    let Some(mut kept) = Kept::read(program)? else {
        return Ok(None);
    };
    let server = Server::new(kept.loft())?;
    let mut tokens = kept.tokens(program)?;
    if tokens.is_good() && server.name_of(&tokens.access).await?.is_some() {
        return Ok(Some((kept, tokens)));
    }
    if let Renewed::Tokens(next) = server.renew(&kept.client, &tokens.refresh).await? {
        // Before anything else, as the ones before are good no more.
        tokens = next;
        kept.pin = server.loft().pin;
        kept.keep(program, tokens.clone())?;
        return Ok(Some((kept, tokens)));
    }
    kept.forget(program)?;
    Ok(None)
}

/// Held until it is dropped. Nothing where nobody has ever signed in.
fn lock(program: &Program) -> Result<Option<File>> {
    if !program.login().exists() {
        return Ok(None);
    }
    let path = program.login_lock();
    let lock = File::create(&path).map_err(|error| Problem::at(&path, error))?;
    lock.lock().map_err(|error| Problem::at(&path, error))?;
    Ok(Some(lock))
}

pub async fn logout() -> Result<()> {
    let program = Program::find()?;
    let _lock = lock(&program)?;
    let Some(kept) = Kept::read(&program)? else {
        return print("You aren't signed in");
    };
    let ended = async {
        let tokens = kept.tokens(&program)?;
        Server::new(kept.loft())?.revoke(&kept.client, &tokens.refresh).await
    };
    let ended = ended.await;
    kept.forget(&program)?;
    match ended {
        Ok(()) => print_done(&format!("Signed out of {}", kept.address)),
        Err(problem) => Err(Problem::said(format!(
            "Signed out on this computer, but couldn't tell {}. Remove “{}” there, in Settings → Sign-in. {problem}",
            kept.address, kept.name
        ))),
    }
}

/// For programs, and in words for a person.
pub async fn standing(program: &Program, look: Look) -> Result<(Option<Shown>, String)> {
    let nobody = |words: &str| (None, look.dotted(Standing::None, &look.leading(words)));
    let Some(before) = Kept::read(program)? else {
        return Ok(nobody(
            "You aren't signed in. Sign in with: loft login <address of your Loft>",
        ));
    };
    let (kept, trouble) = match signed_in(program).await {
        Ok(Some(kept)) => (kept, None),
        Ok(None) => {
            return Ok(nobody(&format!(
                "You're no longer signed in. Sign in again with: loft login {}",
                before.address
            )));
        }
        Err(problem) => (before, Some(problem.to_string())),
    };
    let words = told(&kept, program, look);
    let words = match &trouble {
        None => look.dotted(Standing::Good, &words),
        Some(trouble) => look.dotted(Standing::Unsure, &format!("{words}\n{trouble}")),
    };
    let shown = Shown {
        address: kept.address.clone(),
        name: kept.name.clone(),
        kept: if kept.is_in_file() { "file" } else { "system" },
        trouble,
    };
    Ok((Some(shown), words))
}

fn told(kept: &Kept, program: &Program, look: Look) -> String {
    let signed = format!("Signed in to {} as “{}”", kept.address, look.strong(&kept.name));
    if kept.is_in_file() {
        let place = program.login().display().to_string();
        let words = format!("This system has no keychain, so your sign-in is kept in {place}, which only you can read");
        format!("{signed}\n{}", look.quiet(&words))
    } else {
        signed
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn takes_a_code_only_of_the_sign_in_that_began_here() {
        let of = |asked: &str| code_in(asked, "s1", "https://loft.example.com");
        let iss = "iss=https%3A%2F%2Floft.example.com";
        assert_eq!(of(&format!("/?code=c1&state=s1&{iss}")), Some("c1".into()));
        for asked in [
            "/".to_owned(),
            "/favicon.ico".to_owned(),
            format!("/?code=c1&{iss}"),
            format!("/?code=c1&state=s2&{iss}"),
            format!("/?state=s1&{iss}"),
            format!("/other?code=c1&state=s1&{iss}"),
            "/?code=c1&state=s1".to_owned(),
            "/?code=c1&state=s1&iss=https%3A%2F%2Fevil.example".to_owned(),
        ] {
            assert_eq!(of(&asked), None, "{asked}");
        }
    }
}
