import { oncePerMoment } from "@loft/database/Moment";
import { now, timeOf } from "@loft/database/time";
import { apart, makeFitting, millisOf, rows, uuid } from "@loft/database/Store";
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
import { Cooldown } from "./cooldowns.ts";

const Resting = Schema.Struct({ ...Account.fields, ...Cooldown.fields });
const asAccounts = rows(Account);
const asUntil = rows(Schema.Struct({ until: Schema.Finite }));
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
  const fitting = (yield* makeFitting())("plugin_coding.accounts", Resting);
  const fields = sql`id::text, kind, address, credential, name, person, opens, problem`;
  const restUntil = millisOf(sql, "rest_until");

  return {
    all: sql`SELECT ${fields} FROM plugin_coding.accounts ORDER BY created_at`.pipe(asAccounts, query),
    // Every run of an agent reads them.
    list: oncePerMoment(() =>
      together(
        sql,
        sql`
          SELECT ${fields}, ${restUntil} AS "restUntil", rest_count AS "restCount", spent
          FROM plugin_coding.accounts ORDER BY created_at
        `,
      ).pipe(fitting, query),
    )(undefined),
    /**
     * Has an account rest until then, for a request that was made at `since`. What is asked at the same time is refused
     * together, and makes one. Answers with when it is over.
     */
    rest: Effect.fn("AccountStore.rest")(function* (id: AccountId, since: number, until: number) {
      const isSame = sql`coalesce(rest_until > ${timeOf(since)}, false)`;
      const [rested] = yield* sql`
        UPDATE plugin_coding.accounts SET
          rest_until = CASE WHEN ${isSame} THEN greatest(rest_until, ${timeOf(until)}) ELSE ${timeOf(until)} END,
          rest_count = CASE WHEN ${isSame} THEN rest_count ELSE rest_count + 1 END
        WHERE id = ${uuid(id)} RETURNING ${restUntil} AS until
      `.pipe(asUntil, query);
      return rested?.until ?? until;
    }),
    /** Only an answer to what was asked after a rest says that it is over. */
    endRest: (id: AccountId, since: number) =>
      query(sql`
        UPDATE plugin_coding.accounts SET rest_until = NULL, rest_count = 0
        WHERE id = ${uuid(id)} AND rest_until <= ${timeOf(since)}
      `),
    spend: (id: AccountId, what: string, until: number) =>
      query(sql`
        UPDATE plugin_coding.accounts SET spent = spent || jsonb_build_object(${what}::text, ${until}::float8)
        WHERE id = ${uuid(id)}
      `),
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
