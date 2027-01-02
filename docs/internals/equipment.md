# Equipment

How Loft works out what a thread can use. For people, it is [Equipment](../guide/equipment.md).

An **instance** is one thing: an account, a server, a skill, an environment. Its **ref** names it, such as `mcp/grafana` or `github/octocat`. Four questions are kept apart:

1. **May it be here?** Its zones say so. That is a hard border, and outside of it the thing doesn't exist.
2. **Is it On?** The settings say so, from the narrowest place to the widest.
3. **Is it here now?** What was added or removed by hand has the last word: first for the thread, then for the project.
4. **What may be done with it?** That is up to [Access](access.md).

`domain/src/Equipment.ts` answers the second and third without any service, so the server and the app agree. `equipment/Instances.ts` knows what exists.

## Rules worth knowing

- **Place before exactness.** A project that says `*` beats a zone that says `mcp/grafana`. Within one place, the ref beats the group, that beats the kind, and the kind beats `*`.
- **By hand, for the thread,** unless somebody says otherwise. Subagents share what the thread they work for has.
- **What a person added stays**, even if it becomes Off. What an agent added is gone then.
- **An environment comes only into new projects** when it becomes On, as work is going on in the others.
- **A fork** starts with what the thread had, and then goes its own way.
- **Two of a kind:** `mains` says which one is meant when a tool isn't told.

## Skills

A skill is a folder of the [Agent Skills](https://agentskills.io/specification) form, stored in the database and shown to agents read-only under `/skills`.

The skill and both versions of its files share one scope. `standingIn` checks the zone or the project and its descendants before any equipment setting. Even a link to another project’s files in the same zone does not list its `/skills`. The owner manages all skills on their page, `/skills`; how usual one is for agents stays a setting.

**Imported skills wait for review by default.** An agent does what a skill says. So a person sees every file before an import and every difference before an update, with invisible characters made visible. With automatic skill updates enabled, only checked versions without warnings can skip review. The stored source and both digests must still match when the row is locked. A skill of an MCP server can also be called without importing it: whoever calls it has chosen it, and it's refused if its text has invisible characters.

Nothing of a repository runs, either. Git fetches one commit into an empty bare repository, and files are read by their hash. So there are no hooks, filters or submodules. Links and paths that lead out of the folder are refused.

**When a message calls a skill,** Loft puts its text behind the message. No model can overlook it then, and it works the same on every harness.

## MCP servers

`McpServers` has one connection to each server for Loft's own work. Each thread has its own besides, because a server may ask something in the middle of a call, or keep something for the session.

- **In an environment,** a command is started through its daemon, once for each thread that uses it, and ends with the agent's session. Its tools are offered as they were seen last, so an offer starts nothing.
- **Schemas** are reduced to what OpenAI, Anthropic and Google all accept. Whatever gets lost is said in words.
- **Private addresses** are refused unless the person allows them for that server. This is checked as each connection opens, so redirects and DNS don't lead around it.
- **After a restart,** a call is only repeated if the server says that's harmless.

**Events** of a server wake threads. They arrive by webhook if Loft has a public address, otherwise by push or polling. A subscription stores its place only after the events are written, so nothing is told twice. Where events may have been missed, the agent is told that. Subscriptions of threads that are [left in peace](projects.md#settling) rest.

## Turned off

A connection that a person turned off is a row in `turned_off`, and keeps everything else. Whoever wants to reach it must ask right there where it connects, not only where it is listed.
