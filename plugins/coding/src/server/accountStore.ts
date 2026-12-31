import { oncePerMoment } from "@loft/database/Moment";
import { now } from "@loft/database/time";
import { apart, makeFitting, rows, uuid } from "@loft/database/Store";
import { atomically, inserted, query } from "@loft/database/statements";
import { together } from "@loft/database/together";
import { PluginId } from "@loft/domain/Plugin";
import { Equipment, instanceName } from "@loft/plugin/server/Equipment";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { Account, AccountId, Person } from "../contract/Forge.ts";
import type { AddAccount } from "../contract/Forge.ts";
import { AccountUse } from "../contract/Accounts.ts";

const asAccounts = rows(Account);
const asNames = rows(Schema.Struct({ name: Schema.String }));
// One whose credential has no such name uses none that there is.
const usesApart = apart(AccountUse);
const asAdded = rows(Schema.Struct({ id: AccountId, name: Schema.String }));
const asRemoved = rows(Schema.Struct({ kind: PluginId, name: Schema.String }));
const encodePerson = Schema.encodeEffect(Schema.fromJsonString(Person));
const encodeOpens = Schema.encodeEffect(Schema.fromJsonString(Account.fields.opens));

/** The table `accounts`. */
export const makeAccountStore = Effect.fn("makeAccountStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const equipment = yield* Equipment;
  const fitting = (yield* makeFitting)("plugin_coding.accounts", Account);
  const statement = sql`
    SELECT id::text, kind, address, credential, name, person, opens, problem FROM plugin_coding.accounts ORDER BY created_at
  `;

  return {
    all: statement.pipe(asAccounts, query),
    // Every run of an agent reads them.
    list: oncePerMoment(() => together(sql, statement).pipe(fitting, query))(undefined),
    uses: sql`
      SELECT id::text, kind, name, credential FROM plugin_coding.accounts ORDER BY created_at
    `.pipe(
      usesApart,
      Effect.map((found) => found.fitting),
      query,
    ),
    note: (id: AccountId, problem: string | null) =>
      query(sql`
        UPDATE plugin_coding.accounts SET problem = ${problem}
        WHERE id = ${uuid(id)} AND problem IS DISTINCT FROM ${problem}::text
      `),
    setOpens: Effect.fn("AccountStore.setOpens")(function* (id: AccountId, opens: Account["opens"]) {
      const json = yield* Effect.orDie(encodeOpens(opens));
      yield* query(sql`
        UPDATE plugin_coding.accounts SET opens = ${json}::text::jsonb
        WHERE id = ${uuid(id)} AND opens <> ${json}::text::jsonb
      `);
    }),
    forgetProblems: query(sql`UPDATE plugin_coding.accounts SET problem = NULL WHERE problem IS NOT NULL`),
    /** One that is there already gets its person anew, and keeps its name. */
    add: Effect.fn("AccountStore.add")(function* (
      { kind, address, credential }: AddAccount,
      { person, opens }: Pick<Account, "person" | "opens">,
    ) {
      const taken = yield* sql`SELECT name FROM plugin_coding.accounts WHERE kind = ${kind}`.pipe(asNames, query);
      const name = instanceName(
        person.login,
        taken.map((one) => one.name),
      );
      const json = yield* Effect.orDie(encodePerson(person));
      return yield* sql`
        INSERT INTO plugin_coding.accounts (kind, address, credential, name, person, opens, created_at)
        VALUES (
          ${kind}, ${address}, ${credential}, ${name}, ${json}::text::jsonb,
          ${yield* Effect.orDie(encodeOpens(opens))}::text::jsonb, ${yield* now}
        )
        ON CONFLICT (kind, address, credential) DO UPDATE SET
          person = excluded.person, opens = excluded.opens, problem = NULL
        RETURNING id::text, name
      `.pipe(asAdded, inserted, query);
    }),
    remove: Effect.fn("AccountStore.remove")(function* (id: AccountId) {
      // Together, or another one could have the name in between, and what is said of it would be forgotten.
      yield* sql`
        DELETE FROM plugin_coding.accounts WHERE id = ${uuid(id)} RETURNING kind, name
      `.pipe(
        asRemoved,
        Effect.flatMap((gone) => Effect.forEach(gone, equipment.forget, { discard: true })),
        atomically,
        Effect.provideService(SqlClient.SqlClient, sql),
        query,
      );
    }),
  };
});
export type AccountStore = Effect.Success<ReturnType<typeof makeAccountStore>>;
