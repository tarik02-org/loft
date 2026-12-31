import { rows, uuid } from "@loft/database/Store";
import { now } from "@loft/database/time";
import { inserted } from "@loft/database/statements";
import { together } from "@loft/database/together";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { AccountId } from "../Account.ts";
import { AccountStore, StoredAccount } from "./AccountStore.ts";

const asAccounts = rows(StoredAccount);
const asAdded = rows(Schema.Struct({ id: AccountId, name: Schema.String }));
const asNames = rows(Schema.Struct({ name: Schema.String }));

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return AccountStore.of({
    // Asked for each message, with what other plugins have.
    all: asAccounts(
      together(
        sql,
        sql`
      SELECT id::text, name, team_id AS "teamId", user_id AS "userId", team, url, person, credential,
        reads_direct AS "readsDirect"
      FROM plugin_slack.accounts ORDER BY created_at, id
    `,
      ),
    ),
    add: ({ name, teamId, userId, team, url, person, credential, readsDirect }) =>
      Effect.flatMap(now, (time) =>
        sql`
          INSERT INTO plugin_slack.accounts (name, team_id, user_id, team, url, person, credential, reads_direct, created_at)
          VALUES (${name}, ${teamId}, ${userId}, ${team}, ${url}, ${person}, ${credential}, ${readsDirect}, ${time})
          ON CONFLICT (team_id, user_id) DO UPDATE SET
            team = excluded.team, url = excluded.url, person = excluded.person, credential = excluded.credential,
            reads_direct = excluded.reads_direct
          RETURNING id::text, name
        `.pipe(asAdded, inserted),
      ),
    rename: Effect.fn("AccountStore.rename")(function* (id, name) {
      yield* sql`UPDATE plugin_slack.accounts SET name = ${name} WHERE id = ${uuid(id)}`;
    }),
    setReadsDirect: Effect.fn("AccountStore.setReadsDirect")(function* (id, readsDirect) {
      yield* sql`UPDATE plugin_slack.accounts SET reads_direct = ${readsDirect} WHERE id = ${uuid(id)}`;
    }),
    remove: (id) =>
      Effect.map(
        asNames(sql`DELETE FROM plugin_slack.accounts WHERE id = ${uuid(id)} RETURNING name`),
        ([gone]) => gone?.name,
      ),
  });
});

export const AccountStoreLive = Layer.effect(AccountStore, make);
