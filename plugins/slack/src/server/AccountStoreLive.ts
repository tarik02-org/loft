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

const make = Effect.fn("make")(function* () {
  const sql = yield* SqlClient.SqlClient;

  // Asked for each message, with what other plugins have.
  const all = asAccounts(
    together(
      sql,
      sql`
    SELECT id::text, name, team_id AS "teamId", user_id AS "userId", team, url, person, credential,
      reads_direct AS "readsDirect"
    FROM plugin_slack.accounts ORDER BY created_at, id
  `,
    ),
  );

  const add = Effect.fn("AccountStore.add")(
    ({ name, teamId, userId, team, url, person, credential, readsDirect }: Omit<StoredAccount, "id">) =>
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
  );

  const rename = Effect.fn("AccountStore.rename")(function* (id: AccountId, name: string) {
    yield* sql`UPDATE plugin_slack.accounts SET name = ${name} WHERE id = ${uuid(id)}`;
  });

  const setReadsDirect = Effect.fn("AccountStore.setReadsDirect")(function* (id: AccountId, readsDirect: boolean) {
    yield* sql`UPDATE plugin_slack.accounts SET reads_direct = ${readsDirect} WHERE id = ${uuid(id)}`;
  });

  const remove = Effect.fn("AccountStore.remove")((id: AccountId) =>
    Effect.map(
      asNames(sql`DELETE FROM plugin_slack.accounts WHERE id = ${uuid(id)} RETURNING name`),
      ([gone]) => gone?.name,
    ),
  );

  return AccountStore.of({ all, add, rename, setReadsDirect, remove });
});

export const AccountStoreLive = Layer.effect(AccountStore, make());
