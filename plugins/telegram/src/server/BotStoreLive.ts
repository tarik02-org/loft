import { rows, uuid } from "@loft/database/Store";
import { databaseNow, now } from "@loft/database/time";
import { query, rejectable } from "@loft/database/statements";
import { makeConnectionRows } from "@loft/plugin-chat/contract/connectionRows";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { BotId } from "../Bot.ts";
import { BotStore, StoredBot } from "./BotStore.ts";
import type { WrittenBot } from "./BotStore.ts";
import type { BotAccount } from "./telegram.ts";

const asBots = rows(StoredBot);
const asIds = rows(Schema.Struct({ id: BotId }));

const make = Effect.fn("make")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { change, heard, notHeard, remove, whileHolding } = yield* makeConnectionRows("plugin_telegram.bots");

  const stored = (condition: Statement.Fragment) =>
    sql`
      SELECT id::text, account_id AS "accountId", username, name, zone_id::text AS "zoneId", token,
        kept_days AS "keptDays", hears_mentions AS "hearsMentions", version,
        is_heard AND coalesce(held_until > ${databaseNow}, false) AS "isHeard", problem, needs_person AS "needsPerson"
      FROM plugin_telegram.bots WHERE ${condition} ORDER BY created_at, id
    `.pipe(asBots, query);

  const write = Effect.fn("BotStore.write")(function* ({
    id,
    accountId,
    username,
    name,
    zoneId,
    token,
    keptDays,
    hearsMentions,
    version,
  }: WrittenBot) {
    const [written] = yield* sql`
      INSERT INTO plugin_telegram.bots (id, account_id, username, name, zone_id, token, kept_days, hears_mentions, created_at)
      SELECT ${id}::uuid, ${accountId}, ${username}, ${name}, ${uuid(zoneId)}::uuid, ${token},
        ${keptDays}::integer, ${hearsMentions}, ${yield* now}
      -- Telegram was asked meanwhile, and one that was removed since then does not come back.
      WHERE ${version === null}::boolean OR EXISTS (
        SELECT 1 FROM plugin_telegram.bots WHERE id = ${id}::uuid AND version = ${version ?? 0}::integer
      )
      ON CONFLICT (id) DO UPDATE SET
        username = excluded.username, name = excluded.name, zone_id = excluded.zone_id, token = excluded.token,
        kept_days = excluded.kept_days, hears_mentions = excluded.hears_mentions, version = bots.version + 1,
        problem = NULL, needs_person = false
      RETURNING id::text
    `.pipe(
      asIds,
      rejectable,
      Effect.catchTag("Rejected", () => Effect.succeed([])),
    );
    return written === undefined ? undefined : (yield* stored(sql`id = ${written.id}::uuid`))[0];
  });

  const setAccount = Effect.fn("BotStore.setAccount")(
    (id: BotId, { username, hearsMentions }: Pick<BotAccount, "username" | "hearsMentions">) =>
      change(
        id,
        sql`username = ${username}, hears_mentions = ${hearsMentions}`,
        sql`username = ${username} AND hears_mentions = ${hearsMentions}`,
      ),
  );

  const list = stored(sql`true`);

  return BotStore.of({ heard, notHeard, remove, whileHolding, list, write, setAccount });
});

export const BotStoreLive = Layer.effect(BotStore, make());
