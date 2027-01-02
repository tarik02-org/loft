# How plugins work

A plugin has up to two halves with the same ID: one runs in the server, one in the app. Each half is an Effect `Layer`. Whatever it adds is there for as long as the layer lives, and is gone when the plugin stops.

```mermaid
flowchart LR
  subgraph Server
    S["server half"] -- "adds tools, tables, …" --> L["Loft's server"]
  end
  subgraph App
    W["web half"] -- "adds pages, tabs, …" --> A["Loft's app"]
  end
  W -- "requests" --> S
  S -- "changes of its tables" --> W
```

Most of Loft is made this way: GitHub, Slack, memory, automations, even Pi, which runs the agents. The folders in `plugins/` are the best examples.

## The server half

`src/server/plugin.ts` exports it by default:

```ts
export default ServerPlugin.make({
  id: "launches",
  name: "Launches",
  description: "Launch windows and the wind at each pad, for agents that ask.",
  tables: { migrations, topics }, // optional
  layer: Layer.mergeAll(tools, told),
});
```

A plugin works with Loft in two ways:

**It adds to openings.** An opening takes things of one kind, such as `Tools`, `Told` or `Pages`:

```ts
Skills.add(REVIEW); // a layer
Tools.addMade(Effect.gen(function* () { … })); // one that needs services first
yield* Environments.put(provider); // until the scope closes, for what comes and goes
```

**It uses services** that Loft has, such as `Threads`, `Projects`, `Work` or `Keychain`. `SqlClient` and `HttpClient` of Effect are there too.

`ServerOpenings` and `ServerServices` in `packages/plugin/src/server/ServerPlugin.ts` list all of them. Each is a file of its own in that folder, with its documentation. For the app, they are in `WebPlugin.ts` of `packages/plugin/src/web`, and in `ClientPlugin.ts` and `services.ts` of `packages/plugin/src/client`.

Whatever has a name of its own must begin with the plugin's ID: tabs, commands, kinds of items, tasks for models. Otherwise the plugin doesn't start.

## The half in the app

It draws with React and `@loft/ui`, as the app does. A small one is one file, as in [Your first plugin](first-plugin.md). A larger one has two folders:

- `client/` is what the app knows of the plugin: its requests, words and commands. It draws nothing and uses nothing of a browser, so another kind of app could use it.
- `web/` is what it draws. It may import `client/`, never the other way round.

```tsx
// client/plugin.ts
export class Client extends Context.Service<Client, Effect.Success<typeof makeClient>>()("launches/Client") {}
export const launchesClient = ClientPlugin.make({ id, name, description, layer: Layer.effect(Client, makeClient) });

// web/plugin.tsx
export default WebPlugin.drawn(launchesClient, { layer: … }); // may use `Client`
```

The app draws every component of a plugin separately. So wrap what you show with `within` of `makePluginContext`, to give all of them the same client.

## How the halves talk

By requests of Effect RPC, over the connection the app has anyway:

```ts
export class LaunchesRpcs extends RpcGroup.make(Rpc.make("list", { success: Schema.Array(Reading) })) {}

answers(LaunchesRpcs); // in the server: a layer that needs the handlers
const makeClient = clientOf(LaunchesRpcs, { list: "read" }); // in the app
```

The second argument of `clientOf` says which requests may be sent again if the connection breaks before the answer, such as `read` for one that only looks. The others fail then. `@loft/domain/sentAgain` explains the words.

A stream goes on while nobody can see the app. If it only tells what somebody sees, call it `sight`: it ends after a minute out of sight, and `followed` asks for it anew when the person is back.

**Scripts can ask, too**, with a `POST` to `/api/plugins/launches/rpc`. If a request must come from the person, check who asks with `Asker`.

The app learns of changes in the plugin's tables by itself: see [Data](data.md#tell-the-app-of-changes).

## Turn on, turn off

A person can turn each plugin off in **Settings → Plugins**. Then

- everything it added is gone, together with plugins that need it,
- calls that are running get ten seconds to finish,
- its data stays, until the person deletes it.

`isOffAtFirst: true` is for a plugin that needs something before it can work. `leaves` says, in a sentence, what remains outside Loft when its data is deleted.

In a zone or project, agents can also go without the plugin while it runs. Then its tools, instructions, skills and equipment are left out there. The app keeps the equipment choices for when agents have the plugin again.

**During an update, two servers run at once** on the same database, with the same plugins. So

- keep nothing important only in memory,
- use a key for whatever must happen only once,
- let [migrations only add](data.md#tables).

## Work with another plugin

A plugin gives a service to others under a key that begins with its ID, and names it in `gives`:

```ts
export class Adapters extends Opening<Adapters, ForgeAdapter>()("coding/Adapters") {}

ServerPlugin.make({ id: "coding", …, gives: [Adapters], layer }); // must provide it
ServerPlugin.make({ id: "github", …, uses: [Adapters], layer: Adapters.addMade(adapter) }); // can't run without it
```

| You need the service | Use                                                                    |
| -------------------- | ---------------------------------------------------------------------- |
| always               | `uses`. Your plugin starts after the other one, and stops before it    |
| if it's there        | `whileThere(Adapters, part)`. The part comes and goes with the service |
| in a component       | `givenBy(Tag)` in the layer, and `useGiven` where you draw             |

What others may import is in the plugin's folder `contract/`: tags, schemas and plain functions, nothing with state. A plugin built separately brings its own copy, which works because services are found by their keys.

## What you may import

- **`@loft/plugin`**: the folders `server/`, `client/`, `web/` and `kit/`. The last has parts of pages, such as a field for a credential. `host/` is Loft's own.
- **Of Loft's other packages**, only what `packages/plugin/src/contract.ts` lists. The build refuses anything else and names it.
- **`effect`, `@effect/platform-node` and, in the app, React** come from Loft, as there must be only one of each. `contract.ts` lists which of their modules, and the app has fewer.
- **Everything else** you install is built into your plugin.

## Test it

Test your own code with Vitest and `@effect/vitest`. For a plugin in the repository, `@loft/plugin/testing/pluginHost` stands in for Loft: threads and equipment in memory, no permissions, no model. An agent is whoever calls `use`.

Then run the whole plugin in a Loft with `LOFT_DEMO=true`. The stand-in for a model calls any tool you name:

```text
! launches__note {"pad":"Pad 2","wind":4.5}
```

Loft logs whatever your plugin logs with Effect, under the plugin's name. Write a fixed text and put what varies into fields: `Effect.logWarning("A station does not answer", { station, error })`.
