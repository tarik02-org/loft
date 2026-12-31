# Your first plugin

In about ten minutes you build a plugin that gives agents a reading list: a tool that adds pages to it, a table that keeps them, and a page in Settings that shows them.

You need Node.js, a checkout of Loft with `pnpm install` done, and a Loft to try it on. For the last, `LOFT_DEMO=true pnpm dev` in the checkout will do.

A plugin can do everything Loft can, and nothing holds it back. Only add plugins from people you trust.

## 1. Make the folder

Anywhere outside the checkout:

```text
reading-list/
├── package.json
└── src/
    ├── ReadingList.ts        what both halves know
    ├── server/plugin.ts      the half that runs in the server
    └── web/plugin.tsx        the half that runs in the app
```

`package.json` has the version. Icons come from `lucide-react`, which you install yourself. Everything else in this example comes with Loft.

```json
{
  "name": "reading-list",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "dependencies": { "lucide-react": "^1.0.0" }
}
```

Run `npm install` in the folder.

## 2. What both halves know

The app asks the server by requests. This one lists the entries:

```ts
// src/ReadingList.ts
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

export const PLUGIN = "reading-list";

export const Entry = Schema.Struct({ url: Schema.String, title: Schema.String });

export class ReadingListRpcs extends RpcGroup.make(Rpc.make("list", { success: Schema.Array(Entry) })) {}
```

## 3. The half in the server

It makes a table, offers a tool to agents, and answers the request:

```ts
// src/server/plugin.ts
import { rows } from "@loft/database/Store";
import { query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import { answers } from "@loft/plugin/server/Rpcs";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { Tools } from "@loft/plugin/server/Tools";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { Entry, PLUGIN, ReadingListRpcs } from "../ReadingList.ts";

const Entries = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE plugin_reading_list.entries (
      url text PRIMARY KEY,
      title text NOT NULL,
      added_at timestamptz NOT NULL
    )
  `;
});

const tools = Tools.addMade(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const add = PluginTool.make({
      name: "add",
      category: "write",
      description: "Puts a page on the person's reading list.",
      input: Schema.Struct({ url: Schema.String, title: Schema.NonEmptyString }),
      run: Effect.fnUntraced(function* ({ url, title }) {
        yield* query(sql`
          INSERT INTO plugin_reading_list.entries (url, title, added_at) VALUES (${url}, ${title}, ${yield* now})
          ON CONFLICT (url) DO UPDATE SET title = excluded.title
        `);
        return `“${title}” is on the reading list.`;
      }),
    });
    return { tools: [add], instructions: "When the person wants to read a page later, use `reading-list__add`." };
  }),
);

const asEntries = rows(Entry);
const handlers = ReadingListRpcs.toLayer(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return ReadingListRpcs.of({
      list: () => sql`SELECT url, title FROM plugin_reading_list.entries ORDER BY added_at DESC`.pipe(asEntries, query),
    });
  }),
);

export default ServerPlugin.make({
  id: PLUGIN,
  name: "Reading list",
  description: "Pages to read later, which agents can add to.",
  tables: { migrations: { "0001_Entries": Entries }, topics: { entries: { entries: [] } } },
  layer: Layer.merge(tools, Layer.provide(answers(ReadingListRpcs), handlers)),
});
```

- **The ID** of the plugin names its tables' schema, `plugin_reading_list`, and its tool, `reading-list__add`.
- **The category**, here `"write"`, decides whether the person is asked. For a tool that deletes something it would be `"dangerous"`. See [For agents](agents.md#tools).
- **`topics`** says which tables the app follows. The page below updates by itself when an agent adds something.

## 4. The half in the app

```tsx
// src/web/plugin.tsx
import { settingsParts } from "@loft/domain/SettingsPart";
import { asking } from "@loft/plugin/client/ask";
import { clientOf } from "@loft/plugin/client/OtherHalf";
import { makePluginContext } from "@loft/plugin/client/shared";
import { Pages } from "@loft/plugin/web/Pages";
import * as WebPlugin from "@loft/plugin/web/WebPlugin";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { useQuery } from "@tanstack/react-query";
import * as Effect from "effect/Effect";
import { BookOpenIcon } from "lucide-react";

import { PLUGIN, ReadingListRpcs } from "../ReadingList.ts";

const PARTS = settingsParts({ entries: { title: "Reading list", words: "links pages later" } });

const makeClient = clientOf(ReadingListRpcs, { list: "read" });
const { within, useShared: useClient } = makePluginContext<Effect.Success<typeof makeClient>>();

function ReadingList() {
  const client = useClient();
  const { data: entries = [] } = useQuery({
    queryKey: [PLUGIN, "entries"],
    queryFn: asking(() => client.list()),
  });
  return (
    <SettingsSection {...PARTS.entries}>
      {entries.map(({ url, title }) => (
        <SettingsRow key={url} id={null} title={title} description={url} />
      ))}
    </SettingsSection>
  );
}

export default WebPlugin.make({
  id: PLUGIN,
  name: "Reading list",
  description: "Pages to read later, which agents can add to.",
  layer: Pages.addMade(
    Effect.map(makeClient, (client) => ({
      at: "settings",
      about: "plugin",
      title: "Reading list",
      icon: BookOpenIcon,
      parts: Object.values(PARTS),
      body: () => within(client)(<ReadingList />),
    })),
  ),
});
```

The query's key is the plugin's ID and the name of the topic. That is all the page needs to stay up to date.

## 5. Build and add it

In the checkout of Loft:

```sh
node packages/plugin-build/src/main.ts build ../reading-list
```

It prints where the file is: `reading-list/dist/reading-list-1.0.0.loft`. In Loft, open **Settings → Plugins → Add**, choose the file, and confirm. It runs right away, without a restart.

## 6. Try it

Ask an agent: "Put https://example.com/orbits on my reading list." Then look at the page **Reading list**, in Settings.

With the demo model, write the call yourself:

```text
! reading-list__add {"url":"https://example.com/orbits","title":"How orbits work"}
```

## Change it

Change the code, raise the version in `package.json`, build, and add the file again. Loft replaces the running version. If the new one doesn't start, the one before runs again, and **Settings → Plugins** says why.

A migration that has run never runs again. To change the table, add another one: `"0002_…"`.

## Let an agent write it

An agent can do all of this, and put the plugin into the Loft that it runs in:

1. Turn on **Settings → Updates → Developer mode**. It asks for your password or a passkey.
2. Give a thread an [environment](../guide/environments.md) with a checkout of Loft in it, where `pnpm install` is done. The agent builds the plugin there.
3. Say what you want: "Write a plugin that keeps a reading list, as in `docs/plugins/first-plugin.md`. Build it, and add it to this Loft."

Once the file is built, the agent calls `add_plugin`, and you see a card: **Add “Reading list” 1.0.0 to Loft?** With **Add it**, the plugin runs right away. If it doesn't start, the agent is told why, and an earlier version runs again if there was one.

Loft asks you for each version, whatever the thread's [permissions](../guide/permissions.md) are, because a plugin can read all your credentials. Only a rule that allows `add_plugin` by name skips the question. Look at the code first if you aren't sure what it does.

Turn developer mode off when you're done. The plugins stay. While it's on, agents can also ask to replace Loft itself with [a build of their own](../internals/releasing.md#builds-of-agents).

## Next

- [How plugins work](how-it-works.md): the two halves, and what holds them together
- [For agents](agents.md): more about tools, and what else agents can get
- [In the app](app.md): tabs, menus, commands and forms
- [Build and publish](publishing.md): signing, releases and updates
