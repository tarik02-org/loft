# Credentials

How Loft keeps secrets, and lets agents use them without seeing them. For people: [Keychain](../guide/keychain.md).

## Where they are

`credentials/OwnStore.ts` keeps them in the database, encrypted with `secrets.key` and bound to their name and kind. One copied to another row doesn't open. The key is separate from the database, so a dump alone is worth nothing.

On a deployed server `secrets.key` holds the key itself. Only `loft service` moves it into the [system keychain](../server/backup.md#on-your-own-computer). `secrets/masterKey.ts` replaces the file with a reference or a DPAPI blob after checking that it opens to the same bytes. This also protects the TLS private key: `OwnTlsLive` already seals it in `own_tls`. The public pin stays in the data folder. Nothing is added to the system's trusted certificates.

On macOS each build has a different ad-hoc signature. The signed system tool `/usr/bin/security` creates and reads the entry, so the Keychain need not approve a new Loft on every update. The login keychain must be unlocked. Another program running as the same user can ask the tool too. On every system the service passes the key to its helper through a pipe, never as an argument.

A value goes in once, and never into a log, a draft or an error. It comes out in two ways only: [to the person](#to-the-person) after a proof, or to an agent that they allow to see it with `reveal_credential`. The second one puts it into the thread.

Other places, such as Bitwarden, come from [plugins](../plugins/providers.md#passwords) and follow the same rules.

## Giving one to a command

The value travels inside the connection to the environment and becomes a variable. So it appears in no list of processes. While the command runs, the server keeps it encrypted, to continue hiding it after a restart.

**Output is masked** before it is stored or shown, if the value has four characters or more, also in pieces, with colors in between, in base64, hex, JSON or URL encoding. This prevents accidents. It does not stop a command that wants to give the value away: reversed or cut in half, it passes. Permissions decide who gets a credential, not the mask.

## Git with an account

Agents clone, pull and push with `repos__clone`, `repos__pull` and `repos__push` of the plugin `coding`. Git runs in the environment and gets the account's token as a variable, for the account's host alone.

- **The checkout's settings don't count** while Git has the token. A hook, `core.sshCommand`, `url.*.insteadOf` or a proxy could send it elsewhere. So Git works in an empty folder of its own then, which borrows the checkout's objects: `gitApart.ts`. The checkout's branches and files are changed by a second Git without the token.
- **The address is the one of the account and the repository.** The checkout's remote only says which repository it is, so one over SSH works, too.
- **A yes is for exactly those commits.** They are pushed only if the branch is still where it was when the card was made.
- **What it doesn't stop**: a program of the same user in that environment can read the variable while Git runs, or replace `git` itself.

**`git fetch` in a command** has no login, and nobody is asked for one where the thread has an account on that host. Git ends at once with what to use instead, and the rest of the command goes on. The words come from plugins (`insteadOfLogin` of `Tools`), and Git gets them with the command as a credential helper for that host alone (`gitLogins.ts`).

- **Whoever else has a login goes first.** Git asks helpers in the order files, variables, `-c`. So `gh`, a store or a manager comes before this one. If the command has a helper of its own after it, or there is a program for passwords such as `GIT_ASKPASS`, it says nothing and lets Git go on (`gitLogin.sh`). `GIT_ASKPASS=echo` doesn't count, as npm and Composer set it so that nobody is asked.
- **The question at the terminal is still noticed** ([Harnesses](harnesses.md)) where this isn't asked: after `-c credential.helper=`, or with a Git before 2.31. An agent that wants the person to type a login uses the former.
- **Terminals of the person** don't have it. Git asks there as always.

## Keys never leave

SSH, `age` and GPG keys stay on the server. The command gets a socket, and Loft answers on it. This works on servers over SSH, in sandboxes and on Loft's own machine, not with Loft Link or on Windows:

| Key   | The command sees  | Loft does                                           |
| ----- | ----------------- | --------------------------------------------------- |
| SSH   | `SSH_AUTH_SOCK`   | signs, for one host or purpose at a time            |
| `age` | `SOPS_KEYSERVICE` | opens the key of one file, for `sops` 3.11 or newer |
| GPG   | `GNUPGHOME`       | signs and decrypts, as `gpg-agent` would            |

**The question says what for.** OpenSSH tells the agent which host it talks to, with the host's own signature, and Loft checks that. So a host is known by its key, never by what the command calls it. If nobody knows the host, or it asks on behalf of another one (`ssh -A`), a general permission for the key doesn't count. Only Full access, or a key the person gave to this thread, still does.

What Loft can't see: whether Git pulls or pushes, and which repository.

For `sops`, the file isn't named in the request, so Loft looks for it in the command's folder. A yes is for good, because the command then has the file's key. For GPG, Loft only learns that something is to be signed or opened.

A question can wait for days, but a host hangs up after two minutes. So a yes that took more than half a minute is good for one more try, within ten minutes.

### The way to the socket

`KeyForwarding.offer` makes it, and is the same for any of the three keys. On Loft's own machine it is the socket itself. On a server, OpenSSH forwards it (`ssh -R`). A sandbox has no SSH server, so Loft starts one there: `loft ssh serve`, over the pipes of the daemon, as for [`loft ssh`](environments.md#loft-ssh). Loft is its client and asks it for the same forward (`NodeSocketForward.ts`).

- **Each command has a connection of its own**, and with it an agent that has only the keys of this command. So nothing that is said over it can name another key, command or thread: Loft goes by which connection it is, and by nothing that the sandbox says. The shared agent for commits has one for each key and environment.
- **The program there is not trusted.** It belongs to the user that agents work as, who can replace it. Whoever does that gets what the socket gives, and no more: Loft takes connections to that one socket, 32 at a time, and hangs up if too much waits to be read.
- **It lasts as long as the command**, and is made again after a lost connection or a restart of Loft. The folder with the socket is only for its user, and is deleted with the command.
- **If it can't be made**, the command doesn't start, and the agent is told why. Commits are made without a signature then, also where `ssh-keygen` is missing: Git would refuse them altogether.

**What it doesn't stop**, in a sandbox as on a server: all that runs there as the same user can use the socket while the command runs, also what an agent has downloaded, or a command of another thread in the same sandbox. It can't get the key. For each host Loft asks as if the command itself had asked, so a permission that you gave for a host is good for them too. The agent for commits stays for five minutes after the last command, and signs any commit. Sandboxes of their own keep threads apart.

**Not with Loft Link.** The way would work there. But the person's other programs run as the same user, so any of them could sign with a key that an agent was given. And its sandbox lets programs out only through a proxy, which `ssh` doesn't use. On Windows, OpenSSH wants a named pipe, which `loft ssh serve` doesn't make.

**Plugins** can lend a key to a program on a server (`lentKeys.ts`), not in a sandbox: nobody is asked about hosts there.

## Signed commits

Git gets name, address and signing key with the command, through `GIT_CONFIG_COUNT`, which replaces one that the environment has itself. No file is changed, so two projects in one environment don't mix, and a person's own commits stay theirs.

The agent for commits is separate and signs only commits and tags. Nobody can sign in with it. With GPG, the whole text of the commit goes to the server, because a bare hash could be of anything.

## Signing in to services

A plugin describes a service, and Loft does the OAuth: `Connections`.

- **App, account and use are separate.** An app is who Loft is at the service. An account is who signed in, and is a credential. An MCP server or code host only stores the account's name.
- **The browser that returns must be the one that left**, once and within an hour. A cookie tells.
- **From the desktop app**, sign-in happens in the system's browser, which has no such cookie. It passes the code to the app by `loft://`, and only the window that started can finish. So a stolen link is useless.
- **If the service refuses Loft's address**, the person pastes the address where the browser ended up. Loft takes only the code and the state from it.
- **Renewing** happens once for everybody, two minutes before the end, under a lock across servers. The new token is stored even if whoever asked is gone.
- **The secret of an app** goes only to its token endpoint, and redirects aren't followed.

Agents can do this, too, with `list_services`, `save_credential` and `sign_in`. The person is asked once, when it's known whose account it is.

## Logins

`fill_login` works only on the login's sites, whatever the permissions say. `Tunnels.leadsTo` says whose page it really is, as in Loft's browsers a name can lead to a dev server. A site that is certain counts. A pattern such as "starts with" is left out.

## Copying and replacing

`save_credential` puts a secret that the agent has into a vault with `kept_in`. With `from` it copies one that the agent only names, and with `replaces` it gives a login another password (`agent/puttingCredential.ts`). `keepingIn.ts` writes, for `make_credential` too.

- **Without `kept_in` it stays in Loft**, also if a vault can be written to. `make_credential` prefers the vault, because nobody has had that secret before.
- **A copy and a replacement are always asked about**, whatever is allowed, as a copy can be for more people or pages than its source. The card has both audiences and the sites. It is worked out again right before it is written, also after a vault was unlocked, and nothing is done if it would now say something else, or if the name means another credential.
- **Keys and OAuth tokens** aren't copied: a key never leaves, and Loft renews the token. The codes and the passkey of a login aren't either, and the card says so.
- **Only the password of a login is replaced.** Loft keeps the one before for 30 days, and Bitwarden has the last five in the history of the entry. A note has no history, so it is refused.
- **Once.** A new one in Loft is known by its call (`madeAs`). In a vault, the name is looked for again right before it is written. The same password twice changes nothing.
- **A secret that an agent hands over** is held in Loft, in no zone, until it is where it belongs. So it survives a restart while the person is asked or the vault is locked. If the person agreed and it can't be written after all, it stays for that conversation alone, as the service may not show it again.

## To the person

`POST /api/auth/credential-value` is the only way, for the keychain and for cards alike (`keychain/takingOut.ts`). It gives one password, token or one-time code.

- **It needs a proof**, Loft's password or a passkey, even when signed in. A browser that was left open isn't enough, and below `/api/auth` no API token gets through.
- **It is a request of its own** as the person presses, never over the WebSocket, and answered with `no-store`. The page keeps the value outside of its cache, for a minute at most.
- **Each is a use**, with the thread if it was on a card.
- **Keys and OAuth tokens** are refused: a private key never leaves, and a token that Loft renews would be of no use for long.

**A card** is what `show_credentials` leaves in a thread. The item has names, kinds and the agent's words. `credential_cards` also has the _identity_ of each: when Loft made it, or the ID that a vault gives. So another credential that gets the name later isn't taken for the one that was shown. What else the card says is asked for as it is drawn (`secrets.card`).

- **An agent can only show what its thread may use.** Out of reach, denied by a policy and not there are the same answer. While somebody else has a hand in the turn, it can show nothing.
- **Nobody is asked for leave**, as the person is only told of what is theirs.
- **Outsiders** get an item without the card (`history/told.ts`), and an API token is refused by `secrets.card`.

**One proof does for a card.** It is answered with a _pass_, which is signed for this session and this card, and good for two minutes from the proof, however often it is used. The server keeps no list of them, and its key for them is gone with the process. A pass opens nothing else: neither another card, nor the keychain, nor from another session. What is weaker by it: somebody at the same page within these two minutes gets the rest of that card without a proof. In the keychain each value takes its own.

## For one thread

A credential with a `thread_id` is there for that thread, its subagents and what it began, and is deleted with it. The person gives one with a message, which is also leave to use it. An agent keeps one with `kept_for: "conversation"` of `save_credential` and `make_credential`, and that is no leave: `GivenCredentials.line` says whose it is, and `here` what was given.

## For one project

A credential with a `project_id` is there for that project and those inside it, with their subagents and automations. `makeOfProject` in `credentials/offered.ts` decides it, by the line of the project that asks. Being of the project is no leave: agents are asked as about one of the zone.

**It is in no zone**, whatever somebody writes (`zonesFor` in `OwnStore.ts`). So a version of Loft before this gives it to nobody, and what goes by zones alone can't reach it.

**Its name ends with its project**: `loft/db~8f3a1c02` (`refInProject`). Names are unique, and "already exists" would tell everybody else that it is there. So each project and the zone can have a `loft/db`. Nobody can enter a `~`. People see `loft/db`, agents all of it. An agent that asks for `loft/db` gets the one that it can mean, if there is just one (`meantBy`), so a text from before a move still works.

- **Things of whole zones don't take one**: an MCP server, a provider, a storage, a skill, an environment, the account of a plugin. Their schemas have `SharedCredentialRef`, and `Keychain` of plugins refuses it. What belongs to threads or projects can: a server that an agent connects, and the key for signing commits. Both are looked at again as they are used, as the project may have been moved.
- **`kept_for: "project"`** of an agent means the project that people see. A thread begun in "Harbour" has a project of its own inside that, which is no more than the thread (`meantOf`).
- **What a person is asked** has "Kept for: The project Harbour, and those inside it" in the place of the zone.

**Moving** (`keychain/moving.ts`) is for the person alone. It gives another name, to which the value, code, passkey and previous password are sealed anew. Along go its uses, leaves and cards, and what speaks of it by name in policies, by hand and in the settings and servers that still have it (`carryNames.ts`). `credentials.tryMove` says before who would lose it. A text that a person wrote isn't changed. While its token is being renewed it isn't moved, as the new one would be lost.

**With its project** it moves, is hidden once that is deleted, comes back, and goes for good by the foreign key. If a thread becomes a project of its own, it stays with the old one, and the new one has it from above.

What this doesn't hide: the words of a thread. An agent in the same zone that finds another project's thread by search reads the name there, as anything else that was said.
