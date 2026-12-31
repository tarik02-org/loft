import { ask, rows } from "@loft/database/Store";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { Topic } from "../Topic.ts";

export class TopicStore extends Context.Service<
  TopicStore,
  {
    readonly get: Effect.Effect<Topic | undefined>;
    readonly save: (topic: Topic) => Effect.Effect<void>;
    readonly remove: Effect.Effect<void>;
  }
>()("ntfy/TopicStore") {}

const asTopics = rows(Topic);

export const TopicStoreLive = Layer.effect(
  TopicStore,
  Effect.map(SqlClient.SqlClient, (sql) => ({
    get: Effect.map(ask(asTopics(sql`SELECT address, credential FROM plugin_ntfy.topic`)), ([topic]) => topic),
    save: ({ address, credential }: Topic) =>
      Effect.asVoid(
        ask(sql`
          INSERT INTO plugin_ntfy.topic (address, credential) VALUES (${address}, ${credential})
          ON CONFLICT (one) DO UPDATE SET address = EXCLUDED.address, credential = EXCLUDED.credential
        `),
      ),
    remove: Effect.asVoid(ask(sql`DELETE FROM plugin_ntfy.topic`)),
  })),
);
