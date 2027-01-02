//! The program as a whole, with its sandbox and a real pi-env, against a Loft that is made up.
// In a workspace, `clippy.toml` allows them only in the tests themselves, and not in what helps those.
#![allow(clippy::expect_used, clippy::panic, clippy::unwrap_used)]

mod computer;
mod loft;

use std::time::Duration;

use computer::Computer;
use loft::{Loft, within};
use serde_json::json;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

#[tokio::test]
async fn waits_until_a_person_allows_it_and_is_known_after_that() {
    let loft = Loft::start("one").await;
    let mut computer = Computer::new(&loft);
    let mut call = loft.call().await;
    call.say(json!({ "type": "open", "id": 1, "token": "abc", "program": call.program() }));
    call.say(json!({ "type": "pair" }));
    within("the code", async {
        while !computer.says(&["status"]).contains("with the code") {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await;
    call.say(json!({ "type": "welcome" }));
    let state = call.word("state").await;
    assert!(state.get("paused").is_none());
    assert_eq!(
        state["rules"]["folders"][0],
        json!({ "path": computer.book, "access": "read" })
    );
    assert_eq!(
        state["rules"]["folders"][1],
        json!({ "path": computer.work, "access": "write" })
    );
    assert!(computer.says(&["status"]).contains("is connected to"));
    call.word("beat").await;

    // Another server at the same address, as after somebody took it over, does not get in.
    computer.kill();
    let config = computer.own().join("link.json");
    let text = std::fs::read_to_string(&config).unwrap();
    assert!(text.contains(r#""paired": "one""#), "{text}");
    std::fs::write(&config, text.replace(r#""paired": "one""#, r#""paired": "another""#)).unwrap();
    computer.start();
    loft.answer().await.hangs_up_without_a_word().await;
    loft.answer().await.hangs_up_without_a_word().await;
    assert!(computer.says(&["status"]).contains("A different Loft than before"));
}

#[tokio::test]
async fn brings_the_word_of_an_invitation_until_it_is_let_in() {
    let loft = Loft::start("one").await;
    let mut computer = Computer::new(&loft);
    // Its first call is taken before it ends, or it would be the next one that is answered.
    let first = loft.answer().await;
    computer.kill();
    drop(first);
    computer.says(&["connect", &loft.origin(), "--invitation", "k3ep-9fqd", "--no-service"]);
    computer.start();
    let mut call = loft.answer().await;
    assert_eq!(call.word("hello").await["invitation"], "k3ep-9fqd");
    // The connection broke before Loft had said anything.
    drop(call);
    let mut call = loft.answer().await;
    assert_eq!(call.word("hello").await["invitation"], "k3ep-9fqd");
    call.say(json!({ "type": "welcome" }));
    call.word("state").await;
    drop(call);
    let mut call = loft.answer().await;
    assert!(call.word("hello").await.get("invitation").is_none());
}

// Windows lets nobody but an administrator make a link.
#[cfg(unix)]
#[tokio::test]
async fn is_called_by_its_name_where_a_shell_looks_for_it() {
    let loft = Loft::start("one").await;
    let mut computer = Computer::new(&loft);
    let folder = computer.root.join(".local/bin");
    std::fs::create_dir_all(&folder).unwrap();
    computer.says(&["deny", computer.work.to_str().unwrap()]);
    computer.says(&["deny", computer.book.to_str().unwrap()]);
    let _call = loft.welcome().await;
    let connect = |path: &str| {
        let done = computer
            .command()
            .args(["connect", &loft.origin()])
            .env("PATH", path)
            .output()
            .unwrap();
        String::from_utf8(done.stdout).unwrap()
    };
    let whole = computer.home().join("bin/loft");
    assert!(connect("/usr/bin:/bin").contains(&format!("{} link allow <folder>", whole.display())));
    let path = format!("{}:/usr/bin:/bin", folder.display());
    assert!(connect(&path).contains("  loft link allow <folder>"));
    assert_eq!(std::fs::read_link(folder.join("loft")).unwrap(), whole);
    assert!(whole.is_file());
    computer.says(&["remove"]);
    computer.has_ended().await;
    assert!(std::fs::symlink_metadata(folder.join("loft")).is_err());
}

#[tokio::test]
async fn works_in_the_chosen_folders_and_nowhere_else() {
    let loft = Loft::start("one").await;
    let computer = Computer::new(&loft);
    let mut call = loft.welcome().await;
    let mut env = call.open().await;
    let (work, book, secret, own) = (&computer.work, &computer.book, &computer.secret, computer.own());

    env.write(&work.join("new.txt"), "one").await.unwrap();
    assert_eq!(std::fs::read_to_string(work.join("new.txt")).unwrap(), "one");
    assert!(env.write(&book.join("new.txt"), "one").await.is_err());
    assert!(env.write(&secret.join("new.txt"), "one").await.is_err());
    assert!(env.write(&computer.root.join("new.txt"), "one").await.is_err());

    // A command is held in the same way as pi-env itself.
    let cat = |path: &std::path::Path| format!("cat '{}'", path.join("there.txt").display());
    assert_eq!(env.run(&cat(work)).await, "DECOY");
    assert_eq!(env.run(&cat(book)).await, "DECOY");
    assert!(!env.run(&cat(secret)).await.contains("DECOY"));
    env.run(&format!(
        "ln -s '{}' '{}'",
        secret.display(),
        work.join("link").display()
    ))
    .await;
    assert!(!env.run(&cat(&work.join("link"))).await.contains("DECOY"));
    env.run(&format!(
        "rm '{}'; echo x > '{}'",
        book.join("there.txt").display(),
        secret.join("new").display()
    ))
    .await;
    assert!(book.join("there.txt").exists() && !secret.join("new").exists());

    // Nothing of the program itself, by which it could give itself more.
    for name in ["key", "link.json", "run"] {
        let seen = env.run(&format!("cat '{0}'; ls '{0}'", own.join(name).display())).await;
        assert!(
            !seen.contains("server") && !seen.contains("door") && !seen.contains("control"),
            "{seen}"
        );
        // A key says nothing that one could look for.
        let read = format!(
            "cat '{0}' > /dev/null && echo READ; ls '{0}/' && echo READ",
            own.join(name).display()
        );
        assert!(!env.run(&read).await.contains("READ"), "{name}");
    }

    // Nor who is signed in to Loft. This program itself, which an agent may bring, says that nobody is.
    let login = computer.home().join("login.json");
    let tokens = json!({ "access": "SEALED", "refresh": "SEALED", "until": 0 });
    let signed = json!({ "address": loft.origin(), "client": "one", "name": "loft on SEALED", "tokens": tokens });
    std::fs::write(&login, signed.to_string()).unwrap();
    let copy = work.join(format!("mine{}", std::env::consts::EXE_SUFFIX));
    std::fs::copy(computer.command().get_program(), &copy).unwrap();
    let ask = |home: &str| format!("{home} '{}' status 2>&1", copy.display());
    let named = format!("LOFT_HOME='{}'", computer.home().display());
    for seen in [
        env.run(&format!("cat '{}' 2>&1", login.display())).await,
        env.run(&ask("env -u LOFT_HOME")).await,
        env.run(&ask(&named)).await,
    ] {
        assert!(!seen.contains("SEALED"), "{seen}");
    }
    let said = env.run(&ask(&named)).await;
    assert!(said.contains("You aren't signed in"), "{said}");
    std::fs::remove_file(&login).unwrap();

    // A link that comes in the place of a chosen folder leads nowhere, also in the next sandbox.
    computer.says(&["stop"]);
    std::fs::rename(work, computer.root.join("moved")).unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(secret, work).unwrap();
    #[cfg(windows)]
    std::os::windows::fs::symlink_dir(secret, work).unwrap();
    computer.says(&["resume"]);
    let mut env = call.open().await;
    assert!(!env.run(&cat(work)).await.contains("DECOY"));
}

#[tokio::test]
async fn has_what_people_who_write_programs_need() {
    let loft = Loft::start("one").await;
    let computer = Computer::new(&loft);
    let mut call = loft.welcome().await;
    let mut env = call.open().await;
    let work = computer.work.display();
    let git = format!(
        "cd '{work}' && git init -q . && git config user.name T && git config user.email t@example.com && git add . && git commit -qm one && git log --format=%s"
    );
    assert_eq!(env.run(&git).await.trim(), "one");
    assert_eq!(
        env.run("f=$(mktemp) && echo a > \"$f\" && cat \"$f\"; echo b > ~/b && cat ~/b")
            .await,
        "a\nb\n"
    );
    assert!(env.run("id -un").await.trim().len() > 1);
    // A terminal, in a terminal.
    let mut kept = env.keep("tty; test -t 0 && echo it-is; cat").await;
    env.follow(&mut kept, "it-is").await;
    assert!(kept.output.contains("/dev/"), "{}", kept.output);
}

/// Not while the test waits for it: the connection has to be answered meanwhile.
#[cfg(windows)]
async fn tool(name: &str, words: &[&str]) -> String {
    let done = tokio::process::Command::new(name).args(words).output().await.unwrap();
    String::from_utf8_lossy(&done.stdout).into_owned()
}

/// Of the task that this computer has. The tests run one after the other.
#[cfg(windows)]
async fn task(what: &str) {
    let all = tool("schtasks.exe", &["/Query", "/FO", "CSV", "/NH"]).await;
    let name = all.split('"').find(|word| word.starts_with("\\loft-link-"));
    tool("schtasks.exe", &[what, "/TN", name.expect("a task")]).await;
}

/// The computer, with a task that has the program run, and a command that it runs.
#[cfg(windows)]
async fn with_a_task(loft: &loft::Loft) -> (Computer, loft::Call, loft::PiEnv, loft::Kept) {
    let mut computer = Computer::new(loft);
    computer.kill();
    let connect = computer.command().args(["connect", &loft.origin()]).spawn().unwrap();
    let mut call = loft.welcome().await;
    assert!(connect.wait_with_output().unwrap().status.success());
    let mut env = call.open().await;
    let mut kept = env.keep(LINES).await;
    env.follow(&mut kept, "line 5.").await;
    (computer, call, env, kept)
}

/// The program takes its own task away, once it has told of its end.
#[cfg(windows)]
async fn is_gone_with_its_task(computer: &Computer) {
    computer.says(&["remove"]);
    assert!(!computer.own().exists());
    within("the end of the task", async {
        while tool("schtasks.exe", &["/Query", "/FO", "CSV", "/NH"])
            .await
            .contains("\\loft-link-")
        {
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    })
    .await;
}

/// Its owner may not change its rights either, unless they are an administrator.
#[cfg(windows)]
#[tokio::test]
async fn does_without_a_folder_that_the_sandbox_cannot_be_given() {
    let loft = Loft::start("one").await;
    let computer = Computer::new(&loft);
    let mut call = loft.welcome().await;
    let locked = computer.root.join("locked");
    std::fs::create_dir(&locked).unwrap();
    let locked = locked.to_str().unwrap();
    computer.says(&["allow", locked]);
    tool("icacls.exe", &[locked, "/inheritance:r", "/grant:r", "*S-1-3-4:(RX)"]).await;
    let why = format!("Loft can't give the sandbox access to {locked}: you don't own this folder");
    let mut env = call.open().await;
    env.write(&computer.work.join("new.txt"), "one").await.unwrap();
    assert!(env.write(&computer.root.join("locked/new.txt"), "one").await.is_err());
    let said = computer.says(&["status"]);
    assert!(said.contains(&why), "{said}");

    // Without it nothing is wrong, and it is not taken again.
    computer.says(&["deny", locked, "--yes"]);
    assert!(!computer.says(&["status"]).contains(locked));
    let refused = computer.tries(&["allow", locked]);
    let said = String::from_utf8_lossy(&refused.stderr);
    assert!(!refused.status.success() && said.contains(&why), "{said}");
    assert!(!computer.says(&["status"]).contains(locked));
}

#[cfg(windows)]
#[tokio::test]
async fn has_a_task_that_starts_it_again_after_it_broke_down() {
    let loft = Loft::start("one").await;
    let (computer, _call, mut env, mut kept) = with_a_task(&loft).await;
    let end = format!(
        "Get-CimInstance Win32_Process | Where-Object {{ $_.ExecutablePath -eq '{}' -and $_.CommandLine -match ' run --service' }} | ForEach-Object {{ Stop-Process -Force $_.ProcessId }}",
        computer.home().join("bin").join("loft.exe").display()
    );
    tool("powershell.exe", &["-NoProfile", "-Command", &end]).await;
    env.has_ended().await;
    task("/Run").await;
    let mut call = loft.welcome().await;
    call.open().await.follow(&mut kept, "line 60.").await;

    is_gone_with_its_task(&computer).await;
}

#[cfg(windows)]
#[tokio::test]
async fn has_a_task_whose_program_a_newer_one_replaces() {
    let loft = Loft::start("one").await;
    let (computer, _call, mut env, mut kept) = with_a_task(&loft).await;
    // One that is as new takes the place too.
    let connect = computer.command().args(["connect", &loft.origin()]).spawn().unwrap();
    env.has_ended().await;
    let mut call = loft.welcome().await;
    call.open().await.follow(&mut kept, "line 60.").await;
    assert!(connect.wait_with_output().unwrap().status.success());
    is_gone_with_its_task(&computer).await;
}

/// Windows ends what it has started itself, and that is not always the program. Whichever it is, it is connected in the end.
#[cfg(windows)]
#[tokio::test]
async fn has_a_task_that_somebody_may_end() {
    let loft = Loft::start("one").await;
    let (computer, mut call, _env, mut kept) = with_a_task(&loft).await;
    task("/End").await;
    task("/Run").await;
    if tokio::time::timeout(Duration::from_secs(3), call.is_over())
        .await
        .is_ok()
    {
        call = loft.welcome().await;
    }
    call.open().await.follow(&mut kept, "line 60.").await;
    is_gone_with_its_task(&computer).await;
}

#[tokio::test]
async fn reaches_what_a_person_allowed_and_nothing_else() {
    let loft = Loft::start("one").await;
    let computer = Computer::new(&loft);
    let beside = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = beside.local_addr().unwrap().port();
    tokio::spawn(async move {
        loop {
            let (mut one, _) = beside.accept().await.unwrap();
            let _ = one.read(&mut [0; 4096]).await;
            let _ = one
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 6\r\nConnection: close\r\n\r\nBESIDE")
                .await;
        }
    });
    let mut call = loft.welcome().await;
    let mut env = call.open().await;
    let past = format!("curl -sS -m 5 --noproxy '*' http://127.0.0.1:{port}");
    let through = format!("curl -sS -m 10 --noproxy '' http://localhost:{port}");
    assert!(!env.run(&past).await.contains("BESIDE"));
    let refused = env.run(&through).await;
    assert!(refused.contains("loft link allow localhost"), "{refused}");

    // It counts at once, also for what runs already.
    let mut kept = env
        .keep(&format!("until {through} | grep BESIDE; do sleep 0.1; done; cat"))
        .await;
    computer.says(&["allow", "localhost"]);
    env.follow(&mut kept, "BESIDE").await;
    assert!(
        !env.run(&past).await.contains("BESIDE"),
        "the proxy is the only way out"
    );
    computer.says(&["network", "off"]);
    assert!(!env.run(&through).await.contains("BESIDE"));
    computer.says(&["network", "on"]);
    computer.says(&["deny", "localhost"]);
    assert!(
        !env.run(&through).await.contains("BESIDE"),
        "this computer is not a part of the internet"
    );
}

const LINES: &str = "for i in $(seq 1 60); do echo \"line $i.\"; sleep 0.05; done; cat";

fn lines() -> String {
    (1..=60).map(|i| format!("line {i}.\r\n")).collect()
}

/// A terminal of Windows sends some signs of its own before all else.
fn after_start(output: &str) -> &str {
    &output[output.find("line 1.").unwrap()..]
}

#[tokio::test]
async fn commands_go_on_when_the_program_or_the_connection_ends() {
    let loft = Loft::start("one").await;
    let mut computer = Computer::new(&loft);
    let mut call = loft.welcome().await;
    let mut env = call.open().await;
    let mut kept = env.keep(LINES).await;
    env.follow(&mut kept, "line 5.").await;

    drop((call, env));
    let mut call = loft.welcome().await;
    let mut env = call.open().await;
    env.follow(&mut kept, "line 20.").await;

    computer.kill();
    env.has_ended().await;
    computer.start();
    let mut call = loft.welcome().await;
    let mut env = call.open().await;
    env.follow(&mut kept, "line 60.\r\n").await;
    assert_eq!(after_start(&kept.output), lines());
}

#[tokio::test]
async fn one_server_hands_over_to_the_next() {
    let loft = Loft::start("one").await;
    let _computer = Computer::new(&loft);
    let mut before = loft.welcome().await;
    let mut old = before.open().await;
    let mut kept = old.keep(LINES).await;
    old.follow(&mut kept, "line 5.").await;
    before.say(json!({ "type": "another" }));
    let mut after = loft.welcome().await;
    let mut new = after.open().await;
    // Both have the computer, until the one before lets go.
    assert_eq!(old.run("echo both").await, "both\n");
    drop((before, old));
    new.follow(&mut kept, "line 60.\r\n").await;
    assert_eq!(after_start(&kept.output), lines());
}

#[tokio::test]
async fn pauses_and_stops() {
    let loft = Loft::start("one").await;
    let computer = Computer::new(&loft);
    let mut call = loft.welcome().await;
    let mut env = call.open().await;
    let sign = computer.work.join("sign");
    let kept = env
        .keep(&format!("while sleep 0.05; do echo a >> '{}'; done", sign.display()))
        .await;
    let size = || std::fs::metadata(&sign).map_or(0, |of| of.len());
    let grows = async || {
        let before = size();
        within("a line of what goes on", async {
            while size() <= before {
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await;
        true
    };

    computer.says(&["pause"]);
    env.has_ended().await;
    assert_eq!(
        call.word_where("closed", |word| word["reason"] == "paused").await["id"],
        1
    );
    let program = call.program();
    assert_eq!(call.refused(&program).await["reason"], "paused");
    assert!(grows().await, "what runs goes on: {}", kept.id);

    // Who paused it here does not have it ended from there.
    call.say(json!({ "type": "resume" }));
    assert_eq!(call.refused(&program).await["reason"], "paused");
    computer.says(&["resume"]);
    call.word_where("state", |word| word.get("paused").is_none()).await;
    call.say(json!({ "type": "pause" }));
    call.word_where("state", |word| word["paused"] == "loft").await;
    call.say(json!({ "type": "resume" }));
    call.word_where("state", |word| word.get("paused").is_none()).await;

    // Other folders need another sandbox, and nobody loses a command without having been asked.
    let refused = computer.tries(&["deny", computer.book.to_str().unwrap()]);
    assert!(String::from_utf8_lossy(&refused.stderr).contains("a running command"));
    assert!(grows().await && computer.says(&["status"]).contains("book"));

    // Also one that has left its parents and its terminal.
    let mut env = call.open().await;
    let lost = computer.work.join("lost");
    let line = format!("while sleep 0.05; do echo a >> '{}'; done", lost.display());
    env.run(&format!(
        "(trap '' HUP; {line}) < /dev/null > /dev/null 2>&1 & sleep 0.3"
    ))
    .await;
    call.say(json!({ "type": "stop" }));
    call.word_where("state", |word| word["paused"] == "loft").await;
    env.has_ended().await;
    let sizes = || [&sign, &lost].map(|path| std::fs::metadata(path).map_or(0, |of| of.len()));
    within("the end of all", async {
        loop {
            let before = sizes();
            tokio::time::sleep(Duration::from_millis(300)).await;
            if sizes() == before {
                break;
            }
        }
    })
    .await;
    assert!(sizes().iter().all(|size| *size > 0));

    computer.says(&["resume"]);
    computer.says(&["deny", computer.book.to_str().unwrap()]);
    let mut env = call.open().await;
    let seen = env
        .run(&format!("cat '{}'", computer.book.join("there.txt").display()))
        .await;
    assert!(!seen.contains("DECOY"));
}

#[tokio::test]
async fn answers_programs_and_takes_all_rules_at_once() {
    let loft = Loft::start("one").await;
    let computer = Computer::new(&loft);
    let ask = |words: &[&str]| -> serde_json::Value {
        serde_json::from_str(&computer.says(&[words, &["--json"]].concat())).unwrap()
    };
    let mut call = loft.welcome().await;
    let mut env = call.open().await;
    env.keep("sleep 60").await;
    let (work, book) = (computer.work.to_str().unwrap(), computer.book.to_str().unwrap());
    let rules =
        |folders: serde_json::Value| json!({ "folders": folders, "network": "list", "sites": ["a.com"] }).to_string();

    // Sites count at once, and other folders only once it was said that commands may end.
    let same = json!([{ "path": book, "access": "read" }, { "path": work, "access": "write" }]);
    assert_eq!(ask(&["rules", "--rules", &rules(same)]), json!({ "type": "done" }));
    let fewer = rules(json!([{ "path": work, "access": "write" }]));
    assert_eq!(
        ask(&["rules", "--rules", &fewer]),
        json!({ "type": "wouldEnd", "commands": 1 })
    );
    assert_eq!(ask(&["status"])["rules"]["folders"].as_array().unwrap().len(), 2);

    // Connected once more, as by the command from Loft, and from where other programs are found: what runs goes on.
    let again = |more: &[&str]| {
        let mut command = computer.command();
        command.args([&["connect", &loft.origin(), "--no-service"], more].concat());
        command.env("PATH", "/usr/bin:/bin").output().unwrap()
    };
    assert!(again(&[]).status.success());
    let refused = again(&["--rules", &fewer]);
    assert!(!refused.status.success() && String::from_utf8_lossy(&refused.stderr).contains("--yes"));
    call.open().await;
    assert_eq!(
        ask(&["rules", "--rules", &fewer]),
        json!({ "type": "wouldEnd", "commands": 1 })
    );
    assert_eq!(ask(&["rules", "--rules", "{}"])["type"], "problem");
    assert_eq!(ask(&["rules", "--rules", &fewer, "--yes"]), json!({ "type": "done" }));
    let now = ask(&["status"]);
    assert_eq!(
        (&now["type"], &now["protocol"], &now["link"]["state"]),
        (&json!("state"), &json!(1), &json!("connected"))
    );
    assert_eq!(now["rules"]["folders"], json!([{ "path": work, "access": "write" }]));
    assert_eq!(now["rules"]["sites"], json!(["a.com"]));
    let home = rules(json!([{ "path": computer.root, "access": "write" }]));
    assert_eq!(ask(&["rules", "--rules", &home])["type"], "problem");

    let mut computer = computer;
    let removed: serde_json::Value = serde_json::from_str(&computer.says(&["remove", "--json"])).unwrap();
    assert_eq!(removed, json!({ "type": "done" }));
    computer.has_ended().await;
    let gone: serde_json::Value = serde_json::from_str(&computer.says(&["status", "--json"])).unwrap();
    assert_eq!(gone, json!({ "type": "none", "protocol": 1 }));
}

#[tokio::test]
async fn goes_to_a_loft_without_https_only_if_somebody_says_so() {
    let loft = Loft::start("one").await;
    let mut computer = Computer::new(&loft);
    computer.says(&["remove"]);
    computer.has_ended().await;
    let ask = |words: &[&str]| -> serde_json::Value { serde_json::from_str(&computer.says(words)).unwrap() };
    // Of examples, so nobody answers there.
    let open = "http://192.0.2.7:4400";
    let words = "Without HTTPS, anyone on the network path could run commands on this computer";
    assert_eq!(ask(&["way", &loft.origin(), "--json"]), json!({ "type": "done" }));
    assert_eq!(ask(&["way", open, "--json"]), json!({ "type": "open", "words": words }));

    let refused = computer.tries(&["connect", open, "--no-service"]);
    let said = String::from_utf8_lossy(&refused.stderr);
    assert!(
        !refused.status.success() && said.contains(words) && said.contains("--without-https"),
        "{said}"
    );
    assert_eq!(ask(&["status", "--json"])["type"], "none");
    computer.says(&["connect", open, "--without-https", "--no-service"]);
    assert_eq!(ask(&["status", "--json"])["server"], open);
}

#[tokio::test]
async fn goes_over_to_the_key_of_its_loft_once_it_is_told_and_speaks_to_no_other() {
    let loft = Loft::with_a_key("one").await;
    let _computer = Computer::new(&loft);
    let first = loft.welcome().await;
    assert!(!first.is_tls);
    first.say(json!({ "type": "pin", "pin": loft.pin() }));
    // It looks first whether that gets through.
    assert!(loft.answer().await.is_tls);
    let mut second = loft.welcome().await;
    assert!(second.is_tls);

    // Whoever is Loft for it now could say so, but this is not how a key changes.
    second.say(json!({ "type": "pin", "pin": "KY0331kiAGzNMb+FHDKWJYn/S1RFctmw8Hp7fBUeHuQ=" }));
    second.say(json!({ "type": "pause" }));
    second.word_where("state", |state| state["paused"] == "loft").await;
    drop(second);
    assert!(loft.welcome().await.is_tls);
}

#[tokio::test]
async fn stays_as_it_is_where_no_tls_gets_through() {
    let loft = Loft::start("one").await;
    let _computer = Computer::new(&loft);
    let mut call = loft.welcome().await;
    call.say(json!({ "type": "pin", "pin": "KY0331kiAGzNMb+FHDKWJYn/S1RFctmw8Hp7fBUeHuQ=" }));
    call.say(json!({ "type": "pause" }));
    let turned_away = within("the end of its look", async {
        tokio::select! {
            _ = loft.answer() => false,
            _ = call.word_where("state", |state| state["paused"] == "loft") => true,
        }
    });
    assert!(turned_away.await);
}

#[tokio::test]
async fn has_another_key_from_when_loft_says_that_it_knows_it() {
    let loft = Loft::start("one").await;
    let computer = Computer::new(&loft);
    let mut call = loft.welcome().await;
    let shown = |computer: &Computer| -> serde_json::Value {
        let status: serde_json::Value = serde_json::from_str(&computer.says(&["status", "--json"])).unwrap();
        status["key"].clone()
    };
    call.say(json!({ "type": "newKey" }));
    let told = call.word("nextKey").await;
    let next = loft.next_key(&call, &told);
    assert_ne!(next, call.key);
    assert_eq!(shown(&computer), json!(call.key));

    // What has come of it is lost on the way: it is by its old key, and tells of the same next one.
    let before = call.key.clone();
    drop(call);
    let mut call = loft.answer().await;
    let hello = call.word("hello").await;
    call.key = hello["key"].as_str().unwrap().into();
    assert_eq!(
        (&call.key, loft.next_key(&call, &hello["next"])),
        (&before, next.clone())
    );
    call.say(json!({ "type": "welcome" }));
    call.say(json!({ "type": "keyTaken", "key": next }));
    within("the new key", async {
        while shown(&computer) != json!(next) {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await;
    drop(call);
    assert_eq!(loft.welcome().await.key, next);
}

/// Says each line back, and "all" at the end. After `send <size>` it sends so much instead.
const SERVER: &str = r#"
use IO::Socket::IP;
my $server = IO::Socket::IP->new(LocalHost => $ARGV[0], LocalPort => $ARGV[1], Listen => 5) or die $@;
$SIG{CHLD} = "IGNORE";
$SIG{PIPE} = "IGNORE";
$| = 1;
print "listens\n";
while (my $one = $server->accept) {
    next if fork;
    $one->autoflush(1);
    while (my $line = <$one>) {
        if ($line =~ /^GET /) {
            print $one "HTTP/1.1 200 OK\r\nContent-Length: 6\r\nConnection: close\r\n\r\nINSIDE";
            exit;
        }
        if ($line =~ /^send (\d+)/) {
            print $one "x" x $1;
            exit;
        }
        print $one $line;
    }
    print $one "all";
    exit;
}
"#;

/// On Windows there can be none.
#[cfg(unix)]
#[tokio::test]
async fn leaves_nothing_of_a_command_that_is_not_to() {
    let loft = Loft::start("one").await;
    let computer = Computer::new(&loft);
    let mut call = loft.answer().await;
    let before = call.word("hello").await["traceless"].clone();
    let before: Vec<&str> = before
        .as_array()
        .unwrap()
        .iter()
        .map(|word| word.as_str().unwrap())
        .collect();
    let traceless = |line: &str| {
        let line = line.replace('\'', r"'\''");
        format!("'{}' sh -c '{line}' 2>&1; echo \"ended $?\"", before.join("' '"))
    };
    call.say(json!({ "type": "welcome" }));
    let mut env = call.open().await;
    let (work, book, secret) = (&computer.work, &computer.book, &computer.secret);
    let kept = env.keep("echo mine > ~/mine; echo $$ > ~/process; echo up; cat").await;
    env.follow(&mut { kept }, "up").await;

    // It sees what the others do.
    let line = format!(
        "cat '{0}/there.txt' '{1}/there.txt' ~/mine; cat '{2}/there.txt'",
        work.display(),
        book.display(),
        secret.display()
    );
    let said = env.run(&traceless(&line)).await;
    assert!(
        said.starts_with("DECOYDECOYmine\n") && said.ends_with("ended 1\n"),
        "{said}"
    );
    assert!(!said.replacen("DECOYDECOY", "", 1).contains("DECOY"), "{said}");

    // What it writes is gone, or cannot be written.
    let line = format!(
        "cd '{}' && echo more >> there.txt && echo new > new.txt && cat there.txt new.txt",
        work.display()
    );
    let said = env.run(&traceless(&line)).await;
    let is_layer = said == "DECOYmore\nnew\nended 0\n";
    assert!(
        is_layer || (said.contains("ended 1") && !said.contains("new\n")),
        "{said}"
    );
    assert!(is_layer || cfg!(target_os = "macos"), "{said}");
    assert_eq!(std::fs::read_to_string(work.join("there.txt")).unwrap(), "DECOY");
    assert!(!work.join("new.txt").exists());
    let line = "echo a > \"$TMPDIR/a\" && ls \"$TMPDIR\"";
    for _ in 0..2 {
        assert_eq!(env.run(&traceless(line)).await, "a\nended 0\n");
    }
    let left = || {
        std::fs::read_dir(computer.own().join("run").join("traceless"))
            .unwrap()
            .count()
    };
    assert_eq!(left(), 0);

    // It reaches nothing, whatever a person has allowed.
    let beside = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = beside.local_addr().unwrap().port();
    tokio::spawn(async move {
        loop {
            let (mut one, _) = beside.accept().await.unwrap();
            let _ = one
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 6\r\nConnection: close\r\n\r\nBESIDE")
                .await;
        }
    });
    computer.says(&["allow", "localhost"]);
    let out = computer.own().join("out").join("proxy");
    let get = format!(
        "curl -sS -m 5 --noproxy '' http://localhost:{port}; curl -sS -m 5 --unix-socket '{}' http://localhost",
        out.display()
    );
    let said = env.run(&get).await;
    assert!(said.contains("BESIDE") && said.contains("Loft Link"), "{said}");
    let said = env.run(&traceless(&get)).await;
    assert!(!said.contains("BESIDE") && !said.contains("Loft Link"), "{said}");

    // It has the terminal, ends as the command does, and takes with it what that has left behind.
    let mut seen = env
        .keep(&format!(
            "{}; cat",
            traceless("test -t 0 && test -t 1 && echo it-is; exit 7")
        ))
        .await;
    env.follow(&mut seen, "ended 7").await;
    assert!(seen.output.contains("it-is"), "{}", seen.output);
    assert_eq!(
        env.run(&traceless("sleep 1000 > /dev/null 2>&1 & echo on")).await,
        "on\nended 0\n"
    );
    // Who is ended while they wait for it ends it too.
    let line = format!(
        "'{}' sh -c 'echo on; sleep 1000' & one=$!; sleep 1; kill $one",
        before.join("' '")
    );
    assert_eq!(env.run(&line).await, "on\n");
    within("the end of what nobody waits for", async {
        while left() > 0 {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await;

    // The others go on, and it cannot end them.
    let lives = "kill -0 $(cat ~/process) && echo lives";
    assert!(!env.run(&traceless(lives)).await.contains("lives"));
    assert_eq!(env.run(lives).await, "lives\n");
}

// Windows has no way to close something within a folder that is read.
#[cfg(unix)]
#[tokio::test]
async fn reads_the_home_folder_but_for_what_is_closed_and_writes_in_a_folder_of_it() {
    let loft = Loft::start("one").await;
    let computer = Computer::new(&loft);
    let home = &computer.root;
    let ask = |words: &[&str]| -> serde_json::Value {
        serde_json::from_str(&computer.says(&[words, &["--json"]].concat())).unwrap()
    };
    std::fs::create_dir(home.join(".ssh")).unwrap();
    for (file, text) in [
        (".ssh/key", "DECOY"),
        (".ssh/config", "Host a"),
        (".npmrc", "DECOY"),
        ("notes.txt", "TIDES"),
    ] {
        std::fs::write(home.join(file), text).unwrap();
    }
    let rule = |path: &str, access: &str| {
        let path = if path.is_empty() { home.clone() } else { home.join(path) };
        json!({ "path": path, "access": access })
    };

    // What a window shows as somebody chooses it, and what the command makes of it.
    let begins = json!([rule("", "read"), rule(".ssh", "none"), rule(".npmrc", "none")]);
    assert_eq!(
        ask(&["chosen", home.to_str().unwrap()]),
        json!({ "type": "chosen", "folders": begins })
    );
    assert!(!computer.tries(&["allow", "~"]).status.success());
    computer.says(&["deny", "~/book"]);
    let said = computer.says(&["allow", "~", "--read"]);
    assert!(
        said.contains(&format!(
            "Read only\n  {}\nNo access\n  {}\n  {}\n",
            home.display(),
            home.join(".npmrc").display(),
            home.join(".ssh").display()
        )),
        "{said}"
    );
    computer.says(&["deny", "~/secret"]);
    let refused = computer.tries(&["deny", "~/work/inner"]);
    assert!(String::from_utf8_lossy(&refused.stderr).contains("could move"));
    assert_eq!(
        ask(&["status"])["rules"]["folders"],
        json!([
            rule("", "read"),
            rule(".npmrc", "none"),
            rule(".ssh", "none"),
            rule("secret", "none"),
            rule("work", "write")
        ])
    );

    let mut call = loft.answer().await;
    let before = call.word("hello").await["traceless"].clone();
    let before: Vec<_> = before
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|word| word.as_str())
        .collect();
    call.say(json!({ "type": "welcome" }));
    let mut env = call.open().await;
    let at = home.display();
    let closed = format!(
        "ls -A {at}/.ssh; cat {at}/.ssh/key {at}/.npmrc {at}/secret/there.txt {at}/own/link/link.json {at}/own/link/key"
    );
    let moving =
        format!("cd {at}/work; mv ../.ssh ../.npmrc .; ln -s ../.ssh by-link; cat by-link/key .ssh/key .npmrc");
    let own = "echo mine > ~/mine; cat ~/mine";
    for line in [&closed, &moving] {
        let said = env.run(line).await;
        assert!(
            !said.contains("DECOY") && !said.contains("paired") && !said.contains("config\n"),
            "{said}"
        );
    }
    assert_eq!(env.run(&format!("cat {at}/notes.txt")).await, "TIDES");
    assert_eq!(env.run(own).await, "mine\n");
    env.write(&home.join("work/new.txt"), "one").await.unwrap();
    assert!(env.write(&home.join("notes.txt"), "one").await.is_err());
    assert_eq!(std::fs::read_to_string(home.join(".ssh/key")).unwrap(), "DECOY");

    // The same of one that leaves nothing.
    let said = env
        .run(&format!("{} sh -c '{closed}; cat {at}/notes.txt'", before.join(" ")))
        .await;
    assert!(
        said.ends_with("TIDES") && !said.contains("DECOY") && !said.contains("paired"),
        "{said}"
    );

    // Dropped by the person, it is open, and nothing beside it.
    ask(&["give", home.join(".ssh/config").to_str().unwrap()]);
    let mut env = call.open().await;
    let said = env.run(&format!("cat {at}/.ssh/config; cat {at}/.ssh/key")).await;
    assert!(said.starts_with("Host a") && !said.contains("DECOY"), "{said}");
    let missing = ask(&["take-back", home.join("notes.txt").to_str().unwrap()]);
    assert_eq!(missing["type"], "problem");
}

#[tokio::test]
async fn reads_what_was_dropped_and_nothing_beside_it() {
    let loft = Loft::start("one").await;
    let computer = Computer::new(&loft);
    let ask = |words: &[&str]| -> serde_json::Value {
        serde_json::from_str(&computer.says(&[words, &["--json"]].concat())).unwrap()
    };
    let mut call = loft.welcome().await;
    let film = computer.root.join("film.txt");
    std::fs::write(&film, "FILM").unwrap();
    std::fs::write(computer.root.join("other.txt"), "DECOY").unwrap();
    let at = |path: &std::path::Path| path.to_str().unwrap().to_owned();

    assert_eq!(ask(&["give", &at(&film)]), json!({ "type": "given", "path": film }));
    let state = call.word_where("state", |word| word.get("tickets").is_some()).await;
    assert_eq!(state["tickets"], json!([{ "path": film, "waits": false }]));
    assert_eq!(state["rules"]["folders"].as_array().unwrap().len(), 2);
    let mut env = call.open().await;
    let line = format!(
        "cat '{0}'; echo more >> '{0}'; cat '{1}'",
        film.display(),
        computer.root.join("other.txt").display()
    );
    let said = env.run(&line).await;
    assert!(said.starts_with("FILM") && !said.contains("DECOY"), "{said}");
    assert_eq!(std::fs::read_to_string(&film).unwrap(), "FILM");

    // What is in a folder of theirs needs no ticket, and these are never given.
    let work = computer.work.join("there.txt");
    assert_eq!(ask(&["give", &at(&work)]), json!({ "type": "given", "path": work }));
    for path in [
        &computer.root,
        &computer.own(),
        &computer.own().join("key"),
        &computer.root.join("none"),
    ] {
        assert_eq!(ask(&["give", &at(path)])["type"], "problem", "{}", path.display());
    }
    assert_eq!(ask(&["status"])["tickets"], json!([{ "path": film, "waits": false }]));

    // It outlives the program, and goes as it came.
    let mut computer = computer;
    computer.kill();
    computer.start();
    let mut call = loft.call().await;
    call.say(json!({ "type": "welcome" }));
    let state = call.word("state").await;
    assert_eq!(state["tickets"], json!([{ "path": film, "waits": false }]));
    call.say(json!({ "type": "giveBack", "path": film }));
    call.word_where("state", |word| word.get("tickets").is_none()).await;
    let mut env = call.open().await;
    assert!(!env.run(&format!("cat '{}'", film.display())).await.contains("FILM"));
}

#[cfg(unix)]
#[tokio::test]
async fn reads_beside_what_runs_what_was_dropped_meanwhile() {
    let loft = Loft::start("one").await;
    let computer = Computer::new(&loft);
    let ask = |words: &[&str]| -> serde_json::Value {
        serde_json::from_str(&computer.says(&[words, &["--json"]].concat())).unwrap()
    };
    let mut call = loft.welcome().await;
    let (work, secret) = (&computer.work, &computer.secret);
    let film = computer.root.join("film.txt");
    std::fs::write(&film, "FILM").unwrap();
    let [film_at, secret_at] = [&film, secret].map(|path| path.to_str().unwrap());
    ask(&["give", film_at]);
    let mut env = call.open().await;
    env.keep("echo $$ > ~/process; sleep 1000").await;
    let lives = "sleep 0.2; kill -0 $(cat ~/process) && echo lives";
    let see = format!("cat '{}/there.txt'", secret.display());

    // Nothing ends, and nothing in there sees it.
    ask(&["give", secret_at]);
    let state = call
        .word_where("state", |word| {
            word["tickets"].as_array().is_some_and(|all| all.len() == 2)
        })
        .await;
    assert_eq!(
        state["tickets"],
        json!([{ "path": film, "waits": false }, { "path": secret, "waits": true }])
    );
    assert_eq!(env.run(lives).await, "lives\n");
    assert!(!env.run(&see).await.contains("DECOY"));

    let mut beside = call.open_beside().await;
    assert_eq!(beside.run(&see).await, "DECOY");
    assert_eq!(beside.run(&format!("cat '{film_at}'")).await, "FILM");
    assert!(beside.write(&secret.join("new.txt"), "one").await.is_err());
    let _ = beside.write(&work.join("new.txt"), "one").await;
    assert!(!work.join("new.txt").exists());

    // One that nothing has seen yet goes without a question, and at once.
    assert_eq!(ask(&["take-back", secret_at]), json!({ "type": "done" }));
    beside.has_ended().await;
    let mut beside = call.open_beside().await;
    assert!(!beside.run(&see).await.contains("DECOY"));
    assert_eq!(
        ask(&["take-back", film_at]),
        json!({ "type": "wouldEnd", "commands": 1 })
    );

    // Loft ends nothing by it.
    call.say(json!({ "type": "giveBack", "path": film }));
    call.word_where("state", |word| word.get("tickets").is_none()).await;
    beside.has_ended().await;
    assert_eq!(env.run(lives).await, "lives\n");

    // The next sandbox has what had to wait.
    ask(&["give", secret_at]);
    computer.says(&["stop"]);
    computer.says(&["resume"]);
    let mut env = call.open().await;
    assert_eq!(env.run(&see).await, "DECOY");
    assert_eq!(ask(&["status"])["tickets"], json!([{ "path": secret, "waits": false }]));
}

#[tokio::test]
async fn reaches_what_listens_in_the_sandbox() {
    let loft = Loft::start("one").await;
    let computer = Computer::new(&loft);
    let mut call = loft.answer().await;
    let hello = call.word("hello").await;
    assert_eq!(hello["ports"], true);
    assert_eq!(hello["home"], json!(computer.root));
    call.say(json!({ "type": "welcome" }));
    // On macOS they are among those of the computer that this runs on, so it has to be some that nobody has.
    let free = |address: &str| {
        std::net::TcpListener::bind((address, 0))
            .unwrap()
            .local_addr()
            .unwrap()
            .port()
    };
    let (four, six) = (free("127.0.0.1"), free("::1"));
    // Without a sandbox nobody listens, and none is made for it.
    assert_eq!(call.reach(four).await.err(), Some(json!("nobody")));

    let mut env = call.open().await;
    let script = computer.work.join("server.pl");
    env.write(&script, SERVER).await.unwrap();
    let mut servers = Vec::new();
    for (address, port) in [("127.0.0.1", four), ("::1", six)] {
        let mut kept = env.keep(&format!("perl '{}' {address} {port}", script.display())).await;
        env.follow(&mut kept, "listens").await;
        servers.push(kept);
    }
    // One of the person.
    let outside = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = outside.local_addr().unwrap().port();
    assert_eq!(call.reach(port).await.err(), Some(json!("nobody")));
    // Windows writes its name in other letters.
    let all = env.run("env").await.to_lowercase();
    let proxy = all
        .lines()
        .find_map(|line| line.strip_prefix("http_proxy=http://127.0.0.1:"));
    let proxy = proxy.unwrap_or_else(|| panic!("{all}")).trim().parse().unwrap();
    // On Windows it is outside, as all else of the person.
    let refused = if cfg!(windows) { "nobody" } else { "forbidden" };
    assert_eq!(call.reach(proxy).await.err(), Some(json!(refused)));

    // It reaches its own, and nothing else of the computer.
    let get = |port| format!("curl -sS -m 10 http://localhost:{port}/");
    for port in [four, six] {
        assert_eq!(env.run(&get(port)).await, "INSIDE");
    }
    let refused = env.run(&get(port)).await;
    assert!(
        refused.contains("Nothing that agents have started here listens") || refused.contains("connect"),
        "{refused}"
    );

    for port in [four, six] {
        let mut reached = call.reach(port).await.unwrap();
        reached.send(b"one\n");
        assert_eq!(reached.read(4).await, b"one\n");
        // This side has said all, and the other one goes on.
        call.say(json!({ "type": "ended", "id": reached.id }));
        assert_eq!(reached.read(3).await, b"all");
        assert_eq!(call.word("ended").await["id"], reached.id);
    }

    let line = [&[b'a'; 70_000][..], b"\n"].concat();
    let mut open = call.reach(four).await.unwrap();
    open.send(&line);
    assert!(call.word("taken").await["bytes"].as_u64().unwrap() >= 65_536);
    assert_eq!(open.read(line.len()).await, line);

    // No more than there is room for, and all else goes on beside it.
    let mut large = call.reach(four).await.unwrap();
    large.send(b"send 1000000\n");
    let mut got = large.read(262_144 - 65_535).await.len();
    assert_eq!(env.run("echo beside").await, "beside\n");
    got += large.rest().len();
    assert!(got <= 262_144, "{got}");
    while got < 1_000_000 {
        call.say(json!({ "type": "taken", "id": large.id, "bytes": 100_000 }));
        got += large.read(1).await.len();
    }
    assert_eq!(got, 1_000_000);
    assert_eq!(call.word("ended").await["id"], large.id);

    // Paused, nobody begins anything there. What was begun goes on until it is stopped.
    computer.says(&["pause"]);
    env.has_ended().await;
    assert_eq!(call.reach(four).await.err(), Some(json!("paused")));
    open.send(b"still\n");
    assert_eq!(open.read(6).await, b"still\n");
    computer.says(&["stop"]);
    // Windows breaks off what a program had open that is ended.
    let last = if cfg!(windows) { "closed" } else { "ended" };
    call.word_where(last, |word| word["id"] == open.id).await;
}

#[tokio::test]
async fn is_removed_from_either_side() {
    let loft = Loft::start("one").await;
    let mut computer = Computer::new(&loft);
    let mut call = loft.welcome().await;
    call.open().await;
    computer.says(&["remove"]);
    call.word("removed").await;
    call.is_over().await;
    computer.has_ended().await;
    assert!(!computer.own().exists() && computer.work.join("there.txt").exists());

    let mut computer = Computer::new(&loft);
    let mut call = loft.welcome().await;
    call.open().await;
    call.say(json!({ "type": "remove" }));
    computer.has_ended().await;
    assert!(!computer.own().exists() && computer.work.join("there.txt").exists());

    // It was away when somebody removed it.
    let mut computer = Computer::new(&loft);
    loft.call().await.say(json!({ "type": "refused", "reason": "removed" }));
    computer.has_ended().await;
    assert!(!computer.own().exists());
}

#[tokio::test]
async fn runs_no_program_but_the_one_that_was_named() {
    let loft = Loft::start("one").await;
    let computer = Computer::new(&loft);
    let mut call = loft.welcome().await;
    // The Loft of this test sends its pi-env, whatever it is asked for.
    let other = "0".repeat(64);
    assert_eq!(call.refused(&other).await["reason"], "trouble");
    assert!(!computer.own().join("programs").join(&other).exists());
    call.open().await;
    call.say(json!({ "type": "open", "id": 9, "token": "abc", "program": "../../secret" }));
    call.is_over().await;
}

#[tokio::test]
async fn takes_no_program_in_its_place_that_no_key_of_loft_has_signed() {
    let loft = loft::Loft::start("a").await;
    let mut computer = Computer::new(&loft);
    let mut call = loft.welcome().await;
    // The very file that Loft names, so all that is missing is the signature.
    call.say(json!({ "type": "update", "sha256": call.program(), "signature": "" }));
    let reason = call.word("notUpdated").await["reason"].clone();
    assert!(reason.as_str().unwrap().contains("isn't signed"), "{reason}");
    // It is still there, and does as before.
    call.open().await;
    computer.kill();
}
