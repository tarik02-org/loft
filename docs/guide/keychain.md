# Keychain

The keychain holds your passwords, tokens and keys. Agents can use them without seeing them. It is in **Settings → Keychain**.

## Add a credential

Choose what it is: a token, a login, an SSH key, a GPG key or an `age` key. Give it a name and say what it is for, as agents choose by that. Then choose where it is available: in one [project](#for-one-project), or in the [zones](projects.md#zones) you pick.

Loft encrypts the value. Agents don't see it, but you can: see below.

## See a value

Open a credential and choose **Show** or the copy button. Loft asks for your own password or a passkey each time, then shows the password or token for a minute. If the desktop app signs you in without either, set a password first in **Settings → Sign-in**. This also works for what is in Bitwarden, while it is unlocked. Each time is noted under **Last uses**.

Two things stay hidden even from you: private keys, of which you get the public half, and the tokens of services you signed in to, which Loft renews itself.

## When an agent shows you one

If you need a value yourself, such as the password of something the agent has just set up, ask for it. The agent puts a card into the thread, with a row for each credential: its user name, **Show** and **Copy** for the password, token or one-time code, and the public half of a key. The agent sees no value, and isn't told whether you looked.

- **Confirm once per card.** For two minutes after that, you aren't asked again for what is on the same card.
- **The thread only has the names.** So nothing is given away if you forward or fork it: a fork shows the same card, and a forwarded message has none. Other apps that read your threads get no value either.
- **In Slack and Telegram** there is no card. The agent answers with a link to the thread.
- **If a credential was changed or deleted since**, the card says so. It never shows another one that has the same name now.
- **Keep for good** appears if the credential is only for this thread, and moves it to the keychain, for its project or for zones. Otherwise it's deleted with the thread.

## For one project

A credential can belong to a project, such as the password of its database. Threads of that project and of projects inside it can ask for it. Agents elsewhere don't learn that it exists, and can have one with the same name.

- **Add it** in **Project settings → Where it works**, in the keychain, or with a message. **Credentials** also lists what the project gets from above, and from where.
- **Move…**, in its menu, takes it from a project to zones, and back. Loft first shows what would lose it, such as an MCP server, instructions or an automation. Only you can move one.
- **It isn't a permission.** You're asked before it is used, as with any other.
- **It stays with the project** when you move that. If you delete the project, its credentials are out of reach at once. They come back if you restore it within 30 days, and are deleted with it after that.
- **Not for shared things.** An MCP server, a model provider or an account in the settings is for whole zones, so it can't use a project's credential.

## Give one to an agent

- **With a message:** choose **+ → Credential…**. Take one from the keychain or enter a new one. It can be for this thread only, for its project or for the zone. The agent may use it in this thread without asking, unless the thread's [level](permissions.md#levels) asks about every credential.
- **When the agent asks:** it shows a card that says what it needs and why. You choose or enter one there.

Never type a password or token as plain text. If you paste one, Loft notices and offers to turn it into a credential.

## What agents can do with it

A command gets the credential as a variable, and its value is replaced by stars in the output. You're asked before each use, unless a [rule](permissions.md) allows it. An agent can also ask to see a value itself. If you agree, it stands in the thread, so mostly you shouldn't.

The stars prevent accidents. They don't stop a command that wants to give the value away. So only give a credential to agents and environments you'd trust with it.

**Keys are safer than tokens.** SSH, GPG and `age` keys never leave the server: Loft signs or decrypts for the command, and tells you what for, such as signing in to github.com. You can allow just that one use, permanently if you like. Agents can use keys on servers and in sandboxes, but not on computers with Loft Link.

While the command runs, everything else in the same environment can ask to use the key as well, such as a package that an agent installed. Loft can't tell that from the command itself. So allow a key permanently only for hosts where that is fine.

## Sign in on websites

A login belongs to one or more sites, and is filled in nowhere else. Agents use it in a [browser](browsers.md) in the way you use a password manager. They get neither the password nor the codes as an answer.

A login can also hold

- **one-time codes**: enter the key that the site shows beside its QR code,
- **a passkey** that the agent created on the site for you.

An agent can create a login with a new password when it signs up somewhere, after asking you.

What an agent creates or saves is kept for its zone, for its project, or for its thread alone. The question says which.

## Signed commits

In the settings of a zone, choose the name, address and key for the commits of its agents. A project can have its own. Nothing is written to your Git configuration, so your own commits stay as they are.

They are signed on servers and in sandboxes that have `ssh-keygen`, or `gpg` for a GPG key. Elsewhere, agents commit without a signature.

For GitHub to show **Verified**, add the public key there as a signing key.

## Sign in to services

For GitHub, GitLab, Atlassian and others, you can sign in on their own page instead of making a token. Most of them only allow this to a registered app, so you register one once. Loft shows the address to enter there. An agent with a browser can do all of that for you.

If the service doesn't accept the address of your Loft, enter another one, such as `http://localhost:4400/api/connections/callback`. After signing in, your browser ends on a page that doesn't load. Copy its address into Loft, and you're done.

## Bitwarden

Connect a Bitwarden or Vaultwarden account in **Connections → Passwords**, and agents can use what is in it. You need its API key and your master password, which Loft doesn't keep.

- **Choose one folder or collection**, and Loft reads nothing else.
- **It locks again** after the time you choose. If an agent needs something then, it asks you to unlock it.
- **Loft only reads**, unless you allow it to add and change entries too. Agents can then put new secrets there, copy those you have in Loft, and replace a password. You are asked each time a secret is copied or a password replaced, and Bitwarden keeps the old password in the history of the entry.

## Keep it tidy

Open an entry to see where it is used, and when it was used last. The keychain also points out what needs attention: a sign-in that has expired, a value you have twice, or something nobody has used for 90 days.
