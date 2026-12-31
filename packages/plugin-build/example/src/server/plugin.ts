import { rows } from "@loft/database/Store";
import { now } from "@loft/database/time";
import { inserted, query } from "@loft/database/statements";
import { PluginId } from "@loft/domain/Plugin";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { Tools } from "@loft/plugin/server/Tools";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const Readings = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE plugin_launches.readings (
      id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      pad text NOT NULL,
      wind real NOT NULL,
      read_at timestamptz NOT NULL
    )
  `;
});

const asCounts = rows(Schema.Struct({ count: Schema.Int }));

/** An example of a plugin that is built apart. It has something of each: tables, a tool, and what Loft shares. */
export default ServerPlugin.make({
  id: PluginId.make("launches"),
  name: "Launches",
  description: "How strong the wind was at each pad, for agents that are told so.",
  tables: { migrations: { "0001_Readings": Readings } },
  layer: Tools.addMade(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const note = PluginTool.make({
        name: "note",
        category: "write",
        description: "Keeps how strong the wind is at a pad now, in meters per second.",
        input: Schema.Struct({ pad: Schema.NonEmptyString, wind: Schema.Finite }),
        run: Effect.fnUntraced(function* ({ pad, wind }) {
          yield* query(sql`
            INSERT INTO plugin_launches.readings (pad, wind, read_at) VALUES (${pad}, ${wind}, ${yield* now})
          `);
          const { count } = yield* sql`
            SELECT count(*)::integer AS count FROM plugin_launches.readings WHERE pad = ${pad}
          `.pipe(asCounts, inserted, query);
          return `Noted. ${pad} has ${count} by now.`;
        }),
      });
      return {
        tools: [note],
        instructions: "Keep how strong the wind is with `launches__note` when somebody says it.",
      };
    }),
  ),
});
