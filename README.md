# Loft

> [!WARNING]
> **Loft is new, experimental and raw.** Things break, and anything may change without notice, also your settings and the tables in the database. Try it out, but don't let anything important depend on it yet.

**Your own server where AI agents do your work, and one app to talk to them from any device.**

<img alt="Loft on a phone, a Mac, a PC and in a browser, half in light and half in dark: a request to approve, changed files beside their thread with a terminal below, a chart that an agent drew, and a map that an agent made" src="docs/images/loft.webp">

You write what you want done. An agent does it on your servers and computers, asks when it needs you, and carries on while you are away.

- **Close the laptop, and the work goes on.** Agents run on your server, not in your browser. Pick up any thread on your phone.
- **Agents work where your things are**: on your servers over SSH, on your own computers in the folders you choose, or in a fresh sandbox.
- **You decide what they may do.** They ask before anything dangerous, and use your logins without seeing the passwords.
- **Use the models you have**, from Anthropic, OpenAI or any gateway, or have the thread run in your own Claude Code, OpenCode or Antigravity. If one fails, the next takes over.
- **Everything is beside the thread**: files, changes, terminals, pull requests and a browser that you and the agent share.
- **They reach you, and you reach them**, by notifications, Slack or Telegram, on a schedule, or when a check fails.

## A look inside

<img alt="A thread in which an agent asks whether it may run a command, with the buttons Allow, For longer and Decline" src="docs/images/request.webp">

**It asks when it matters.** Allow it once, for longer, or say what to do instead.

<img alt="Changed files beside the thread that made them" src="docs/images/changes.webp">

**Read the changes where they were made.** Comment on a line, and the agent gets your comment.

<img alt="An open file, the files of the project beside it, and a terminal below" src="docs/images/terminal.webp">

**Work in the same place as your agents**, with the same files and terminals.

<img alt="A map of a spaceport with its free and taken landing pads, beside the thread that asked for it" src="docs/images/craft.webp">

**See it instead of reading about it.** Ask for a map, a chart or a report, and the agent makes a page of it beside the thread.

<img alt="Two phones: the list of threads, where one needs an answer, and the request in that thread" width="640" src="docs/images/phone.webp">

**All of it fits a phone.** Recent threads open without a connection, and what you write then is sent later.

## Try it

On Linux or a Mac with Apple silicon, with `curl` and `jq` but no key for any model:

```sh
tag=$(curl -fsSL 'https://api.github.com/repos/tarik02-org/loft/releases?per_page=100' |
  jq -er '[.[] | select(.prerelease and (.draft | not) and (.tag_name | test("^v[0-9]+[.][0-9]+[.][0-9]+-nightly[.][0-9]{8}[.][0-9a-f]{7}$")))] | max_by(.published_at).tag_name') &&
  curl -fsSL "https://github.com/tarik02-org/loft/releases/download/$tag/loft-server-$(uname -sm | sed 's/Darwin/macos/;s/Linux/linux/;s/ /-/').tar.gz" | tar xz loft &&
LOFT_DEMO=true ./loft
```

Open the link that it prints, and choose a password. A stand-in plays the model: write `$ ls /` in a thread, and it runs that command.

To change Loft, [start it from a checkout](docs/internals/development.md).

## Run it on a server

```sh
docker run -d --name loft --stop-timeout 90 -p 127.0.0.1:4400:4400 \
  -v loft-data:/data -v loft-home:/home/node \
  ghcr.io/tarik02-org/loft:nightly
docker logs loft   # has the link that sets your password
```

Then open Settings → Models and add your provider. To reach Loft from other devices, give it [an address with HTTPS](docs/server/https.md#behind-a-proxy).

## Extend it

Most of Loft is made of plugins: GitHub, Slack, browsers, automations, memory. Turn off what you don't need, or [write your own](docs/plugins/first-plugin.md). Agents can write them too, right from inside Loft with [developer mode](docs/plugins/first-plugin.md#let-an-agent-write-it) on.

## Documentation

[**All pages**](docs/README.md), or straight to yours:

- [Using Loft](docs/README.md#using-loft)
- [Running a server](docs/README.md#running-a-server)
- [Writing plugins](docs/README.md#writing-plugins)
- [Changing Loft](docs/README.md#changing-loft), with the rules in [AGENTS.md](AGENTS.md)

## Where it stands

Loft is an early prototype, built for one person per server. There is no stable release yet: every three hours, if `master` has changed, a new nightly comes out.

## Take part

Something is broken or missing? [Open an issue](https://github.com/tarik02-org/loft/issues). A pull request begins with an issue too: say there what you want to change, and wait for an answer before you put work into it.

## Thanks

To [T3 Code](https://github.com/pingdotgg/t3code) first of all, and to [everyone else](ACKNOWLEDGEMENTS.md) whose ideas and code are in Loft.

## License

[MIT](LICENSE)
