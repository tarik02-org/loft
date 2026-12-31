---
"@loft/server": minor
---

Loft is your own server where agents work for you, with an app to talk to them: in a browser, on a phone, or as a desktop app. It is made for one person.

### Threads

- A thread is a conversation with an agent. It continues while the app is closed, and after Loft restarts.
- Threads belong to projects, which share files, instructions and settings. You can make one without a thread, and drag projects into others. A thread can become a project of its own. Once the pull requests of a project or a thread are merged, its row says when it leaves the list: at once, after an hour or after a day, as you choose. Without any, it leaves after some days. "Do not settle" keeps a project. What happens outside and what is planned doesn't wake a settled project or thread: once it's back, its agent is told what it missed. Closing the tab of a thread only hides it. Only looking into one doesn't bring it back. You can restore a deleted project for 30 days.
- Files, Git changes, terminals, browsers and pull requests open in tabs beside the thread. The keys for tabs are those of a browser, and the ones you closed can be brought back. You can also open files in your editor.
- Files, pictures and captures stand in the text of your message where you put them, so an agent knows which one you mean.
- A message you send is on all your devices at once, also while it still waits for the agent.
- You can edit a sent message or fork a thread. The earlier version is kept.
- The sidebar leads to your projects, environments, and all open pull requests and issues that you have to do with. You find them by words and filters, and with Enter also closed ones on GitHub, GitLab and Jira. You drag its pages into your order, and those you seldom need behind “Show more”.
- One search finds threads, messages, commands and settings. Long lists to choose from have a search in them. Type `/` in a message for commands.
- You choose what of an agent's work a thread shows: thoughts, commands, file changes, messages and more, each with or without its content, everywhere, in a zone or in a project. The rest is one press away. A list of the edited files stands under each answer.
- Agents can ask you questions with choices, forms and files. Your answers stay in the thread as your message, with the questions quoted, or as a row if you prefer. Your browser and phone notify you when an agent is waiting, has failed or is done.
- The app opens right away, even on a slow connection. Offline, you can read recent threads, and what you write is sent later.

### Agents

- Agents run with Pi, on models from the providers you add, or in a Claude Code, OpenCode or Antigravity on your server, which you sign in to from the settings.
- You choose the model, how much it thinks and how much context it gets, for a thread, a project or everywhere. If a provider fails, the next one takes over, and the page Usage shows what is left of your plan.
- Agents can give work to subagents, start threads and projects, and write scripts that call their tools. What you or others said goes along as a quotation with its files, there and back, and in answers and questions too: with who said it, where and when. With your next message, an agent knows what you have merged, closed or settled meanwhile, and after a break how long it was and what time it is. You set how many threads and projects of one agent work at the same time. Others wait for their turn.
- Agents report what gets in their way in Loft. You answer it on the page Problems, or have an agent go through it, and the next one that meets the same knows.
- They use terminals like you do, including REPLs, menus and editors, in Bash or in any other shell that is there, such as PowerShell on Windows. You choose the shell of your own terminals. Your passwords stay hidden from them, and you hear within seconds when a command waits for you to type.
- Skills come from Git repositories, MCP servers or you. Agents remember facts for a project, a repository, a zone or everywhere.
- Agents can make and change images with a model of your providers, whichever model they run on themselves.
- Agents tell you what gets in their way in Loft itself, and learn from your answers and from what other agents did about it.
- Agents can show charts, comparisons and sketches as pages beside the thread, and keep them up to date.
- Automations start work on a schedule, when a service sends a request, or for each issue and pull request that a search finds.

### Where agents work

- On your servers over SSH, on your computers with Loft Link, or in sandboxes: small virtual machines that Loft creates on a Linux server with KVM, or on your own Mac or PC with Windows, where they leave room for you. Agents wait their turn when all are taken, and go on by themselves when that server was away. A template can follow a tag of its image, and newer ones come with the other updates.
- Clone a repository into any folder you choose, from your accounts or any address.
- Agents clone, pull and push with your account, without seeing its token. You are asked before they push to the main branch, replace commits or delete a branch.
- Loft also connects to your SSH hosts, with a terminal and their files, and installs nothing there. Agents follow your rules on them.
- A page has all sandboxes, by their projects, with a search and filters. It shows how much room each takes, and archives, deletes or updates many at once.
- You and your agents share the same browsers. They run on an Aperture server, and can use a proxy or one of your computers to reach the internet. Loft fills in logins, so agents never see passwords.
- Portal gives a dev server its own address, for you, anyone with the link, or everyone. It needs a domain.

### What agents may do

- A permission level sets how far an agent goes: Read only, Ask first, Colleague, Standard, Full access, or one of your own. Policies set it for single tools, everywhere, in a zone or in a project. An agent that writes to another thread gives it no more than its own level, and lowers one that you chose by hand only if it says so.
- By default, you're asked before anything dangerous, such as a merge. A small model may approve it first if your own messages already ask for it, also those in another thread that the agent shows it. What a colleague or a bot may ask for without you, you write on their page in Contacts. You can turn that off in Settings → Permissions. If you don't answer for some minutes, the agent continues with something else. Nothing is allowed by that, and you can still answer later.
- Every project is in a zone. Zones keep accounts, credentials, model providers, environments and memories apart, for example work and home. Something can be in all zones, in all but some, or only in those you choose.
- The keychain stores passwords, tokens, passkeys, SSH and GPG keys, all encrypted. Agents use them by name, and can create new ones without seeing them. Keys never leave Loft: commands on servers and in sandboxes sign with them from there. If you need a value yourself, an agent shows it on a card that only you can open. A credential can be for one project alone, and no other learns of it. Logins, SSH keys and notes can also come from Bitwarden.

### What Loft connects to

- GitHub, GitLab and Jira: you and your agents can read, write and review, and a failed check or a comment can wake a thread. A pull request is made ready, reviewed, edited, updated, merged or closed on its page, and its files are marked as seen. Changes unfold to the whole file. Agents can put screenshots into what they write there, also of the browser that they work in. They can also work on Confluence pages.
- Slack and Telegram: talk to your agents from there, and let others do so by your rules. Agents can write there first if you allow it, mention people there, and send files. In Slack they can also search and read as you, and send messages as you after you've seen them.
- S3 buckets, at any service that speaks S3: agents list and read in those that you choose, and ask before they copy, replace or delete something. They never see the access key.
- MCP servers, at an address or as a command in an environment. Their events can wake a thread, and agents can connect new ones. Loft is an MCP server itself, for apps that you give limited access.

### Running it

- As a container image or a single file for Linux, on x64 and arm64. It includes a database, or uses PostgreSQL 18 or newer, which allows updates without downtime.
- Files in threads are stored encrypted, on the server or in S3 buckets.
- Loft tells you about new versions or installs them automatically, and goes back if one doesn't start properly.
- Most of Loft is made of plugins that you can turn off or replace. You can add others, signed or unsigned. In developer mode, agents can add their own plugins and builds of Loft.
- To change Loft itself, turn on the plugin Element picker: point at any part of the app, and an agent gets a picture of it and its place in the code.
- The documentation of your version is in Loft itself, at `/docs`, as pages and as Markdown. Agents read it to tell you how something is done.
- Settings → Licenses shows the license of Loft and of all software in it.
