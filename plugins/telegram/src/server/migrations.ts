import type { Topics } from "@loft/plugin/server/Tables";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { TOPICS } from "../topics.ts";

/**
 * `bots`: those that Loft speaks as. The token is a credential of Loft.
 *
 * - `version` goes up with each change by a person, so that a server knows when to begin anew.
 * - `holder` is the server that asks Telegram for what the bot hears, until `held_until`: `@loft/database/holding`.
 * - `is_heard`: Telegram has answered that server.
 * - `kept_days`: for how long messages are kept, or none for good.
 * - `problem` is why it is not heard, and `needs_person` whether that stays so until somebody does something.
 *
 * `groups`: those that a bot is in. What is said in one is kept only once `is_kept`.
 *
 * `messages`: what the bots have heard and said, as Telegram tells a bot nothing of it a second time. `place` is where it
 * belongs: `places.ts`. `content` is the message as `effect/chat` has it.
 */
const Tables = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE plugin_telegram.bots (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      account_id text NOT NULL UNIQUE,
      username text NOT NULL,
      name text NOT NULL,
      zone_id uuid NOT NULL REFERENCES zones,
      token text NOT NULL,
      hears_mentions boolean NOT NULL,
      kept_days integer,
      version integer NOT NULL DEFAULT 1,
      holder uuid,
      held_until timestamptz,
      is_heard boolean NOT NULL DEFAULT false,
      problem text,
      needs_person boolean NOT NULL DEFAULT false,
      created_at timestamptz NOT NULL
    )
  `;
  yield* sql`
    CREATE TABLE plugin_telegram.groups (
      bot_id uuid NOT NULL REFERENCES plugin_telegram.bots ON DELETE CASCADE,
      chat_id text NOT NULL,
      name text NOT NULL,
      is_kept boolean NOT NULL DEFAULT false,
      joined_at timestamptz NOT NULL,
      PRIMARY KEY (bot_id, chat_id)
    )
  `;
  yield* sql`
    CREATE TABLE plugin_telegram.messages (
      bot_id uuid NOT NULL REFERENCES plugin_telegram.bots ON DELETE CASCADE,
      chat_id text NOT NULL,
      message_id bigint NOT NULL,
      place text NOT NULL,
      author_id text NOT NULL,
      said_at timestamptz NOT NULL,
      content jsonb NOT NULL,
      PRIMARY KEY (bot_id, chat_id, message_id)
    )
  `;
  yield* sql`CREATE INDEX messages_place ON plugin_telegram.messages (bot_id, place, message_id)`;
  yield* sql`CREATE INDEX messages_author ON plugin_telegram.messages (bot_id, author_id, said_at)`;
});

export const migrations = { "0001_Tables": Tables };

/** What the app sees of the tables, and the columns that only the server looks at. */
export const topics = {
  bots: { bots: ["holder", "held_until", "version"], groups: [] },
} satisfies Record<keyof typeof TOPICS, Topics[string]>;
