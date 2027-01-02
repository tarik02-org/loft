# Loft Link

The part of the program `loft` that lets agents work on a person's own computer. It is in `crates/cli/src/link`. How people use it: [Your computer](../guide/your-computer.md).

```text
loft link run ........ the service: rules, the call to Loft, the proxy
  └── sandbox ........ lives on when the service restarts
        └── loft link door ... starts a daemon for each connection
              └── pi-env ..... files, commands, terminals
```

## The rules are the computer's

They are in `link.json` on the computer. Loft is told what they say and can't change them. It can pause, stop and remove, which only takes away.

- **A folder** is read and write, read only, or closed. The narrowest rule counts. Inside a folder that agents may write to, nothing can be closed: whoever can write around it can move it out.
- **The home folder is never writable.** Files in it start programs that nothing holds back. The places of keys (`KEYS` in `config.rs`) are closed with it.
- **What is closed stays closed**, also if it's replaced, created later, or a link.
- **`~/.loft` is always closed.** Otherwise an agent could have a program of its own started outside the sandbox.
- **`~` at the beginning of a path is the person's home folder**, as they write it in a task. Loft makes a full path of it before it gets here, so that the rules see the same as if that had been written. What runs in the sandbox has a home of its own, and bare commands begin there.
- **The proxy is the only way out**, and asks the rules every time. It also checks the address behind a name. So only a name the person has allowed can lead into the computer's own network.

What this doesn't prevent: an agent that may write in a folder can leave a script there that the person runs later.

## The sandbox on each system

|           | macOS                              | Linux                         | Windows                             |
| --------- | ---------------------------------- | ----------------------------- | ----------------------------------- |
| Made with | `sandbox-exec`                     | bubblewrap                    | a user of its own, `loft-sandbox`   |
| Network   | the computer's, one port reachable | its own                       | the computer's, ten ports reachable |
| Service   | LaunchAgent `loft.link`            | user unit `loft-link.service` | a task at sign-in                   |

All that differs is in `crates/sandbox` and `link/system`. On Windows, a [fork](https://github.com/tarik02-org/sandbox-runtime) of `srt-win` does it. Nothing can be closed inside a readable folder there, and tools that use Windows' own TLS don't reach the network.

Windows lets only the owner of a folder, or someone with full control, give others access to it. The service runs without an administrator's rights, so `allow` refuses other folders. If that changes later, the sandbox starts without the folder, and Loft and `loft link status` say which one and why. That weakens nothing: without rules that close something, a missing folder only takes access away.

`crates/sandbox/tests/closed.rs` has the sandbox report what it can see, the same on each system.

A command that must leave nothing behind (**Read only**) runs in a second sandbox beside the first. On Windows there is none, and the command is refused.

## How it calls

The program opens a WebSocket to `/api/link`. It speaks JSON for words, and bytes with a channel number for streams. `crates/cli/protocol` has an example of each word, and the tests of both sides read them.

- **It proves who it is** with a key pair. It signs what the server sends, together with the address it called, so a server in between can't use the signature.
- **A new computer** comes with a random word from the command that Loft shows. The word works for one computer and ten minutes. Without it, the person compares a code.
- **Keys change every 90 days.** The new one is signed with the old one, and Loft drops the old one as soon as it has the new. Until the program has heard that, it signs with both, so a lost answer does no harm.
- **Every few seconds** both sides say that they are there. After 15 seconds of silence, the other one counts as gone.
- **Two servers**, during an update: the old one says `another`, and the program calls again and serves both.
- **Connections to ports have a window** of 256 KB. Otherwise a download nobody reads would block everything else on the connection.

## Loft's own key

A Loft without a certificate answers TLS on the same port, with a key of its own. Commands that Loft shows contain its hash, the **pin**, and the program speaks to that key alone. When the key changes, the old one signs the new one. So whoever knows an older key follows by themselves, up to seven keys back.

## Tickets

If a person drops a file from their computer onto a message, agents may read exactly that, even outside the allowed folders. Dropping it is the permission, and only the app on that computer can ask for it. No word from the server can.

It's read-only, belongs to the computer rather than one project, and ends when its threads are settled by the person or deleted. If commands are running, the sandbox isn't restarted for it: Loft reads the file through a second daemon until then. Windows can't do that, so the file is uploaded instead.

## Updating

A program sent by Loft is installed only if it's signed with Loft's key, and is newer. So somebody who takes over a server can't put programs onto its computers.

`loft update`, run by the person, goes by the hash instead. They asked for it.

The new program has to state its version before it replaces the old one. If the service isn't up within 20 seconds, the old one returns.

## Working on it

```sh
cd crates && LOFT_TEST_PI_ENV=<path to a pi-env> cargo test
```

`programs.yml` builds for all systems on Linux, with `zig` as the linker. Apple's development kit isn't needed: `crates/cli/apple` lists the names we link to, written by hand. If you use another one, the linker says which is missing.

`pnpm bundle` takes the files from `crates/cli/dist`. A Loft without them offers no command.
