# Install Loft

Loft is one server for one person. You need a Linux machine with x64 or arm64, or a Mac with Apple silicon, some disk space for its data, and nothing else: a database is built in.

Choose one of three ways:

|                                                | Good for                     | Needs                                                       |
| ---------------------------------------------- | ---------------------------- | ----------------------------------------------------------- |
| [Container image](#run-the-image)              | most servers                 | Docker or Podman                                            |
| [Single file](#run-the-single-file)            | a machine without containers | `git`, `ssh` and `curl`; on Linux glibc and `libatomic` too |
| [From a checkout](../internals/development.md) | changing Loft itself         | Node.js and pnpm                                            |

There is no stable release yet. Every three hours, if `master` has changed, a **nightly** is published with a tag of its own. The image `:nightly` follows the newest one. It converts the data of an older one. [Going back](updates.md#while-there-are-only-nightlies) has limits.

## Run the image

```sh
docker run -d --name loft --stop-timeout 90 -p 127.0.0.1:4400:4400 \
  -v loft-data:/data -v loft-home:/home/node \
  -e LOFT_ORIGIN=https://loft.example.com \
  ghcr.io/tarik02-org/loft:nightly
docker logs loft
```

- **`/data`** holds everything Loft keeps. Loft runs as the user 1000, who must be able to write there. For a folder of your own, run `chown 1000:1000` on it first.
- **`/home/node`** only matters if [agents work on the server itself](sandboxes.md#agents-on-the-server-itself).
- **`LOFT_ORIGIN`** is the address you open Loft at. Without it, Loft only answers on `localhost`.
- **`--stop-timeout 90`** gives running answers [time to finish](#stop-it).

To use PostgreSQL 18 or newer instead of the built-in database, set `LOFT_DATABASE_URL`. This allows [updates without a gap](updates.md#without-a-gap). [compose.yaml](../../compose.yaml) runs both, from a checkout: `pnpm install`, `pnpm bundle`, then `docker compose up -d --build`. An image you build this way has no Loft Link and no program for sandbox servers, unless you also build the [Rust programs](../internals/development.md#rust).

## Run the single file

With `jq`, this gets the one for your system from the newest nightly in [Releases](https://github.com/tarik02-org/loft/releases), and starts it:

```sh
tag=$(curl -fsSL 'https://api.github.com/repos/tarik02-org/loft/releases?per_page=100' |
  jq -er '[.[] | select(.prerelease and (.draft | not) and (.tag_name | test("^v[0-9]+[.][0-9]+[.][0-9]+-nightly[.][0-9]{8}[.][0-9a-f]{7}$")))] | max_by(.published_at).tag_name') &&
  curl -fsSL "https://github.com/tarik02-org/loft/releases/download/$tag/loft-$(uname -sm | tr ' ' -).tar.gz" | tar xz loft &&
LOFT_DATA_DIR=$HOME/loft-data LOFT_ORIGIN=https://loft.example.com ./loft
```

It unpacks itself into `program` in the data folder at the first start. Alpine isn't supported, as it has no glibc. If you see "Exec format error" on arm64, your kernel refuses files of this kind. Oracle's does. Use the image there.

**On a Mac**, get it with `curl`, as above. If a browser downloads it, macOS refuses to start it, since Apple hasn't signed it: run `xattr -d com.apple.quarantine loft` once.

**On Windows**, it's new, and nobody has tried it yet. Get `loft-Windows-x86_64.zip` from the same release, unpack it, and start `loft.exe`. Git for Windows gives agents a Bash; without it, their commands run in PowerShell.

### Check the download

Each release is signed. In the folder with your download, also get `SHA256SUMS` and `SHA256SUMS.sig`:

```sh
echo "loft ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAzjQV57oW2lnfDPYd+Jy/eZy8DCODQt80ZDtCf+MZAu" > allowed
ssh-keygen -Y verify -f allowed -I loft -n file -s SHA256SUMS.sig < SHA256SUMS \
  && sha256sum --check --ignore-missing SHA256SUMS
```

## Set the password

The first start writes a link to the log. Open it and choose a password. If you don't use it, the next start writes a new one.

**If you forget the password**, this prints a link that sets a new one, while the server keeps running:

```sh
docker exec loft node resetPassword.mjs               # the image
LOFT_DATA_DIR=$HOME/loft-data ./loft reset-password   # the single file, with the same variables
```

The link is valid for an hour. A new password signs out all devices. Passkeys and API tokens remain, so remove those you don't know in **Settings → Sign-in**.

## Next

- [HTTPS](https.md), for other devices, passkeys and notifications
- [What to back up](backup.md)
- [All variables](configuration.md)
- [First steps](../guide/first-steps.md) in the app

## Health

`GET /api/health` needs no sign-in. It answers `200` when Loft is ready, and `503` when the database doesn't answer or the server is stopping. The image checks it every 30 seconds.

## Stop it

When Loft is told to stop, no agent starts another step, and answers that models are writing get a minute to finish. So give it 90 seconds before it is killed: `--stop-timeout 90` in Docker, `stop_grace_period: 90s` in Compose, `TimeoutStopSec=90` in systemd, `terminationGracePeriodSeconds: 90` in Kubernetes.

| What is running                                                   | After the restart                                         |
| ----------------------------------------------------------------- | --------------------------------------------------------- |
| Commands in environments, scripts, subagents, questions to you    | continue                                                  |
| An answer that took longer                                        | is requested again                                        |
| Commands in the workspace, or on the server itself in a container | get the same minute, then they end, and the agent is told |
| Calls of MCP servers, and of plugins' tools that change something | get the same minute, then they end, and the agent is told |

If Loft is killed earlier, nothing is lost except the answer that was being written.

`LOFT_STOP_PATIENCE` changes the minute. If you make it longer, change the 90 seconds, too. [An update](updates.md) waits for up to half an hour instead.
