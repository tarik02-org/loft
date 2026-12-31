import type { Topics } from "@loft/plugin/server/Tables";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { TOPICS } from "../topics.ts";

/**
 * `workspaces`: those that a bot of Loft is in. Tokens are credentials of Loft, and what requests are signed with is sealed
 * here. `hook_key` is the end of the address that requests come to.
 *
 * - `version` goes up with each change by a person, so that a server knows when to begin anew.
 * - `holder` is the server that has the socket, until `held_until`: `@loft/database/holding`.
 * - `is_heard`: the socket is open, or a request that was signed right has come.
 * - `problem` is why it is not heard, and `needs_person` whether that stays so until somebody does something.
 *   `token_problem` is apart from it, as what is heard does not depend on the bot's token.
 *
 * `accounts`: the person in a workspace. The token is a credential of Loft, and `name` is by which settings and agents
 * speak of one. Whoever is added again is the same one.
 *
 * `sent`: what agents have sent as the person, by the channel and the time that Slack knows it by. It is written before
 * that is known, so that nobody who hears of it first takes it for the person's own word.
 */
const Tables = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE plugin_slack.workspaces (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      team_id text NOT NULL UNIQUE,
      app_id text NOT NULL,
      name text NOT NULL,
      url text NOT NULL,
      zone_id uuid NOT NULL REFERENCES zones,
      way text NOT NULL CHECK (way IN ('socket', 'webhook')),
      bot_token text NOT NULL,
      app_token text,
      signing_secret bytea,
      hook_key uuid NOT NULL UNIQUE,
      version integer NOT NULL DEFAULT 1,
      holder uuid,
      held_until timestamptz,
      is_heard boolean NOT NULL DEFAULT false,
      problem text,
      needs_person boolean NOT NULL DEFAULT false,
      token_problem text,
      created_at timestamptz NOT NULL,
      CHECK (way <> 'socket' OR app_token IS NOT NULL),
      CHECK (way <> 'webhook' OR signing_secret IS NOT NULL)
    )
  `;
  yield* sql`
    CREATE TABLE plugin_slack.accounts (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      name text NOT NULL UNIQUE,
      team_id text NOT NULL,
      user_id text NOT NULL,
      team text NOT NULL,
      url text NOT NULL,
      person text NOT NULL,
      credential text NOT NULL,
      reads_direct boolean NOT NULL,
      created_at timestamptz NOT NULL,
      UNIQUE (team_id, user_id)
    )
  `;
  yield* sql`
    CREATE TABLE plugin_slack.sent (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      team_id text NOT NULL,
      channel text NOT NULL,
      ts text,
      begun_at timestamptz NOT NULL,
      UNIQUE (team_id, channel, ts)
    )
  `;
});

export const migrations = { "0001_Tables": Tables };

/** What the app sees of the table, and the columns that only the server looks at. */
export const topics = {
  workspaces: { workspaces: ["signing_secret", "holder", "held_until", "version"] },
  accounts: { accounts: [] },
} satisfies Record<keyof typeof TOPICS, Topics[string]>;
