# Talk to the outside

How a plugin receives webhooks, answers for its own domain, brings chats into Loft, and notifies the person.

**One rule for all of it:** whatever arrives is a stranger's word, until you've proved otherwise. It gives nobody any rights, and agents must see it marked as such.

## Webhooks

A service sends a `POST` to `/api/hooks/<name>/<key>`:

```ts
Hooks.addMade(
  Effect.map(Stations, ({ withKey, all }) => ({
    name: "launches",
    longest: 256 * 1024, // bytes, at most 1 MB
    find: (key) => …, // what this address is, what a request must show, and who handles it
    list: all, // for the keychain
  })),
);
```

`find` answers with `shows`, and Loft checks it before your code sees the request:

| `shows`                         | The request must have                                                   |
| ------------------------------- | ----------------------------------------------------------------------- |
| `Address`                       | nothing but the right address                                           |
| `Proof` with a signature        | a signature of the body, as GitHub sends it                             |
| `Proof` with a `TimedSignature` | one of the time and the body, valid for five minutes, as Slack sends it |
| `Proof` with a token            | a token in a header, as GitLab sends it                                 |

`receive` then answers with what happened: `Taken`, `Ignored`, `Said`, `Later`, `Unreadable` or `TooMany`. Loft turns that into the right status.

- **The name must be listed** in `packages/server/src/site/openRoutes.ts`. So a plugin that isn't part of Loft can't open an address of its own this way.
- **`find` runs before anything is checked**, for everybody. Make it one question by an index.
- **The same request can come again**, by the service or by somebody who saw it. Use a key, and limit how much one address can cause in an hour.
- **`refused`** tells you how many requests were turned away. Show it to the person, because a wrong secret looks like silence otherwise.

## Requests of your own page

Use [RPC](how-it-works.md#how-the-halves-talk) for almost everything. For large files or streams, `Requests` answers whatever is asked below `/api/plugins/<id>/at`, by any method, for people who are signed in. `fileResponse` sends a file safely, and `useUpload` in the app sends one in pieces.

## A domain of your own

```ts
yield * Hosts.put({ domain: "pages.example.com", answer });
```

Your plugin then answers every request for a host below that domain, as `plugins/portal` does. Nobody has checked who sends them. The domain has to [lead to this Loft](../server/https.md#a-domain-for-portals).

## A program that calls Loft

If something runs on a server that Loft can't reach, let it call. `Programs` takes its connection, a WebSocket to `/api/program/<name>`. Anybody can connect, so the program must prove who it is, by signing the address it called and the `pin`. When `ending` answers, Loft is about to stop or has a new key, and the program should call again.

`plugins/microsandbox` does this. Loft only gives out programs it was built with.

## When several servers run Loft

Leave webhooks on every server. For a loop that only one server should run, such as polling a bot, give each connection a stable name. In your plugin’s server layer:

```ts
import * as Cluster from "@loft/plugin/server/Cluster";

const singleton = yield * Cluster.singletons;
yield * singleton(`weather:poll:${accountId}`, poll).pipe(Effect.forkScoped);
```

`poll` runs until interrupted and handles its own failures. Closing its scope removes the registration. Without a cluster it runs here. When ownership moves there may briefly be two listeners. Keep the database lease and deduplicate events by service ID, as `plugins/chat` does.

If other servers must call the one holding a live connection, use an entity instead. Define the RPCs and a stable key for the plugin’s local implementation. `plugins/microsandbox/src/server/routeServers.ts` shows the full route:

```ts
class Registration extends Context.Service<Registration, Cluster.Binding<Local>>()("weather/Registration") {}

const runner = yield * Cluster.runner;
const host = yield * Cluster.ProgramHost;
if (!runner || !host) {
  return local;
}

yield * Cluster.bind(host, Registration, local, (slot) => runner.register(Routes, handlers(slot)));
const client = (yield * runner.client(Routes))("weather");
```

The runner keeps the handlers across plugin reloads. Read `slot.current` **on each call**, not at registration. It is `undefined` while the plugin is off. Keep sockets and streams in the plugin scope, not the registration. For data that must survive a restart, use [the database](data.md), not a live connection.

## People

`Who` identifies somebody for good: the service, the place, and the ID there. Names and handles can change hands, so never identify anybody by them.

- **`People`** adds the people of a service. They can then be mentioned with `@`, and are among the [contacts](../guide/memory.md#contacts).
- **`written` of `People`** turns Loft's links to people into the mentions of a service, so that they are notified there. Whom an agent mentions in a chat, that chat's connection writes: see `mention` [below](#a-chat-service).
- **A tool** can answer with `people`: those it read about, or gave something to.

If a service doesn't let you keep names, set `areNamesKept: false`. Then only the ID is stored.

## Messages from a service

Who wrote it decides what you use:

| It is from                              | Use                                      | What it may do                                      |
| --------------------------------------- | ---------------------------------------- | --------------------------------------------------- |
| the person, from an account they linked | `Person`                                 | everything they can do in the app. Approvals count  |
| somebody else                           | `Work` with a `writer` and `standingFor` | only what the level you name allows, in one project |

**Only use `Person` for an account the person has linked in the app**, recognized by the ID the service gives. Never go by a name or by what a message says.

`Person` can `begin` a thread, `say` something, `answer` a request, `stop` an agent, and `follow` what a thread says. Give each message a `key`, so that it counts once, and a `via`, so that everybody sees where it was written. Secrets can't be given this way.

## A chat service

For another Slack or Telegram, you don't need any of that. `plugins/chat` handles rules, threads, approvals and replies. Add a connection for each workspace:

```ts
ServerPlugin.make({ id: "crew-chat", …, uses: [Connections], layer });
yield * Connections.put(connection); // until the scope closes
```

`ChatConnection` in `plugins/chat/src/contract/Connections.ts` says what a service must provide. It builds on `ChatAdapter` of `effect/chat`. The rest is optional: reactions, forwarding, groups, and showing that an agent is at work. `plugins/telegram` is the smaller example.

- **Accept an event only once it is stored.** The service sends it again otherwise.
- **`mention`** says how a text there calls somebody, such as `<@U1>`. Loft has checked before that they may be called. `notifying` then lets that one message notify them, and nobody else.
- **`aloneWith`** decides where approvals go. A direct chat can have several people in it, so don't go by the kind of chat.

## Notify the person

```ts
NotificationChannels.add({
  title: "Launch board",
  isReady: Effect.map(store.get, (board) => board !== undefined),
  tell: ({ title, body, url, before }) => board.write({ id: before, title, body, url }), // answers with its ID
  takeBack: (id) => board.wipe(id),
});
```

Loft decides what is told, and when. It passes the ID that `tell` answered to the next notification of the same thread, as `before`, and to `takeBack` once the person has seen it. So you need no table. If sending doesn't work, fail with `NotTold`. Loft tries again, unless `isFinal` is true.

Channels are off until the person turns them on. If your plugin does nothing else, call `turnOn` when they set it up.

## A terminal for the person

`Terminals` runs a program on Loft's own server and shows it in the app, such as `ssh`. It survives a restart of Loft, but not a new container. Agents can't reach it. The command is visible to others on that machine, so pass secrets another way.
