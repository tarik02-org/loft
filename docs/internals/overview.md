# How Loft is put together

For everybody who changes Loft: its parts, how a message travels through them, and which package holds what.

[CONTEXT.md](../../CONTEXT.md) has the names of things. The [guide](../README.md#using-loft) says what they do for a person.

```mermaid
flowchart TB
  app["App: browser, phone, desktop shell"]
  outside["Chats and webhooks"]
  mcp["Apps over MCP"]
  subgraph server["Server"]
    rpc["Requests"]
    threads["Threads, projects, access"]
    history["History"]
    harness["Harness: Pi, Claude Agent, …"]
    tools["Tools"]
    plugins["Plugins"]
  end
  db[("PostgreSQL or PGlite")]
  env["Environments: servers, computers, sandboxes"]
  models["Providers of models"]
  app --> rpc --> threads --> history --> db
  outside --> plugins --> threads
  mcp --> threads
  threads --> harness --> models
  harness --> tools --> env
  tools --> plugins
  harness --> history
  db -- "tells of changes" --> rpc
```

Three decisions explain most of the rest:

- **Agents don't run where they work.** They run in the server, or in a program that the person signed in to on a server of theirs. An environment only gets a small daemon for files, commands and terminals. So no key for a model ever leaves the server, and an environment can disappear without taking a thread along.
- **What was said belongs to Loft, not to the harness.** A thread can move to another harness, and it survives one that is turned off. See [History](history.md).
- **The database is the only truth.** Everything important is written before it is done. A server can be killed at any moment, and the next one continues. Two servers can work on one database at the same time, as they do during an update.

## A message on its way

```mermaid
sequenceDiagram
  participant A as App
  participant S as Server
  participant D as Database
  participant H as Harness
  participant M as Model
  A->>S: threads.send, with an ID the app made
  S->>D: message in the inbox, thread is running
  S-->>A: accepted
  S->>H: submit
  H->>M: request
  M-->>H: answer, with a tool call
  H->>D: record the call
  H->>S: run the tool
  S->>S: Access: allowed, or ask the person
  S-->>H: result
  H->>D: record result and answer
  D-->>S: something changed
  S-->>A: new items
```

If the connection breaks before "accepted", the app sends the message again, and the ID makes it count once. If the server dies after it, the next one finds the message in the inbox.

## Packages

| Package        | Holds                                                                 |
| -------------- | --------------------------------------------------------------------- |
| `domain`       | schemas and all requests, shared by server and app                    |
| `server`       | the server                                                            |
| `client`       | what the app knows and does, without a page                           |
| `web`          | the app: what is drawn, and what only a browser has                   |
| `ui`           | components that know nothing of the app                               |
| `docs`         | makes the pages of the documentation, for a Loft or any other host    |
| `desktop`      | the shell for the app on Macs, Windows and Linux                      |
| `engine`       | the contract of harnesses, with its tests                             |
| `plugin`       | the contract of plugins                                               |
| `plugin-build` | builds, packs and signs plugins                                       |
| `database`     | what stores and migrations share                                      |
| `mcp`          | the client for MCP servers, and Loft as one                           |
| `utils`        | small things without a home                                           |
| `lint`         | our own lint rules                                                    |
| `ci`           | what CI and releases run                                              |
| `pictures`     | takes the [pictures of the README](../../packages/pictures/README.md) |

`plugins/` has the plugins that come with Loft, and `crates/` the programs in Rust: `loft` with Loft Link, and Loft Microsandbox.

`client` has no page, so a native app can use it, too. The compiler holds that: it is built without the types of a browser.

## Where to go from here

- [Development](development.md) to run, check and build it, and [Writing tests](testing.md)
- [Database](database.md) before you add a table or a store
- [The web app](web-app.md) and [How the app behaves](interface.md) before you change a page
- [How plugins work](../plugins/how-it-works.md), as most features are plugins

## One runtime on two processes

In [cluster mode](../server/configuration.md#two-server-processes-on-linux), `Ownership.ts` registers a singleton and an entity on one Effect Cluster shard. PostgreSQL holds the runner registry and shard locks. For each new TCP connection, either process asks the entity for the singleton's socket. The answer is transient. `NodeClusterIngress` pipes bytes, including TLS and upgrades, without parsing, authorizing or retrying requests. `NodeSharedPort` and the usual guards on the owner still decide who can do what.

Only the singleton builds `ServicesLive`. A thread's live text, Stop and Continue, tool calls, environment connections, pending answers, provider probes, schedules, notification senders and plugin listeners therefore meet in the same process, whichever port they used. PostgreSQL and the data folder keep their usual jobs; there is no second durable RPC queue. [Provider failures](models.md) follow the runtime in the data folder.

A runner can lose its database session while still executing. Before building any services the singleton must also bind an abstract Linux socket named after the data directory's device and inode. It holds that socket through shutdown. Loss of a shard interrupts the runtime; a successor cannot start until shutdown finishes or the kernel closes the socket on death. A suspended owner blocks progress rather than letting two runtimes act at once. The fence does not abort an external operation already dispatched.

After takeover the normal thread leases, inbox, saved calls and pending decisions drive recovery. Signals and partial live output are not durable. A conditional database claim has one winner, not an exactly-once effect in another system. A request may have committed even if the connection broke before the answer. An interrupted probe may have reached a provider; after takeover one thread can probe again. A plugin or remote service must deduplicate its own external effects.
