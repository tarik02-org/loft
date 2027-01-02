# Documentation of Loft

Every page, by what you want to do. [Words of Loft](../CONTEXT.md) has the name of each thing.

## Using Loft

- [First steps](guide/first-steps.md): from a new server to a thread in which an agent works for you

Working with agents:

- [Threads](guide/threads.md): messages, commands, answers, and going back to try again
- [The workspace](guide/workspace.md): tabs, files, terminals, search, and Loft on a phone
- [Projects](guide/projects.md): folders, settings, zones, snoozing and settling
- [Agents at work](guide/agents.md): subagents, waiting, questions, and pages they make
- [Permissions](guide/permissions.md): what agents may do, and what they ask
- [Problems](guide/problems.md): what gets in the way of agents in Loft, and your answers
- [Notifications](guide/notifications.md): what you're told, where and when

What agents work with:

- [Environments](guide/environments.md): your servers, sandboxes, and SSH hosts
- [Your computer](guide/your-computer.md): Loft Link, the desktop app, and the program `loft`
- [Models](guide/models.md): providers, harnesses, profiles and costs
- [Equipment](guide/equipment.md): MCP servers, skills and S3 buckets, and which threads have them
- [Kubernetes clusters](guide/kubernetes.md): agents that find what is wrong there, and what they may change
- [Keychain](guide/keychain.md): passwords, tokens and keys, and signing in to services
- [Browsers](guide/browsers.md): pages you and an agent share, dev servers and portals
- [Code](guide/code.md): changes, pull requests, issues and Confluence
- [Memory](guide/memory.md): what agents remember, and the people they know

Beyond the app:

- [Slack and Telegram](guide/chats.md): agents in your chats, for you and for others
- [Automations](guide/automations.md): work on a schedule, or when something happens
- [Apps and scripts](guide/apps-and-scripts.md): your Loft in other apps, over MCP

## Running a server

- [Install](server/install.md): the image or a single file, the password, health, stopping
- [Configuration](server/configuration.md): every environment variable
- [HTTPS and addresses](server/https.md): a proxy, a domain for portals, or a home network
- [Updates](server/updates.md): by itself, by hand, without a gap, and going back
- [Compatibility](server/compatibility.md): which versions work together, and what to update first
- [Backup](server/backup.md): what to keep, restoring, and moving to PostgreSQL
- [Files and storage](server/files.md): S3 buckets, limits, and what is deleted
- [Sandboxes and the server itself](server/sandboxes.md): more places for agents to work
- [Logs, traces and metrics](server/telemetry.md): what Loft says, and where to send it

## Writing plugins

- [Your first plugin](plugins/first-plugin.md): a tool, a table and a page, in ten minutes
- [How plugins work](plugins/how-it-works.md): the two halves, and what holds them together
- [For agents](plugins/agents.md): tools, instructions, skills, and what wakes a thread
- [In the app](plugins/app.md): pages, tabs, menus, commands and forms
- [Data](plugins/data.md): tables, files and secrets
- [Provide something to work with](plugins/providers.md): accounts, machines, storage and passwords
- [Talk to the outside](plugins/outside.md): webhooks, chats, people and notifications
- [Build and publish](plugins/publishing.md): signing, releases and updates

## Changing Loft

Start with the [overview](internals/overview.md) and the rules in [AGENTS.md](../AGENTS.md).

Working on it:

- [Development](internals/development.md): running, checking and building Loft
- [Writing tests](internals/testing.md): which ones, on which level, and without waiting
- [Reviews](internals/reviews.md): what a reviewer looks for, and what is worth mending
- [Releasing](internals/releasing.md): nightlies, releases, the bundle and signatures

Threads and agents:

- [History](internals/history.md): how threads, versions and forks are stored
- [Harnesses](internals/harnesses.md): what runs an agent, long calls, and what happens after a crash
- [Context](internals/context.md): what an agent reads, tags, and handing over a thread
- [Models](internals/models.md): who runs a model, and what comes next if it can't
- [Scripts](internals/scripts.md): how they survive a restart

What agents work with, and how far they go:

- [Access](internals/access.md): who decides, and the limits of others
- [Projects and zones](internals/projects.md): what is passed down, moved and deleted
- [Equipment](internals/equipment.md): what a thread has, skills and MCP servers
- [Environments](internals/environments.md): the daemon, sandboxes and SSH
- [Loft Link](internals/loft-link.md): the sandbox on a person's computer
- [Credentials](internals/credentials.md): keeping secrets, and lending them
- [Connections to other services](internals/services.md): chats, code hosts, browsers, notifications

Server and app:

- [Database](internals/database.md): stores, migrations, and how changes are heard
- [Files](internals/files.md): storing, sending and deleting them
- [The web app](internals/web-app.md): loading, updates, and working offline
- [How the app behaves](internals/interface.md): tabs, settings, themes, and what is kept
- [The desktop shell](internals/desktop.md): what a page may do in it
