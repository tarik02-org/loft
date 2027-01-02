import { rows } from "@loft/database/Store";
import { now, timeOf } from "@loft/database/time";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { ConnectionId } from "../../contract/Chat.ts";
import type { Owner } from "../../contract/Chat.ts";

/** The account of the person who uses Loft. */
const StoredOwner = Schema.Struct({
  connectionId: ConnectionId,
  userId: Schema.String,
  name: Schema.String,
  /** The chat that they have with the bot alone. */
  direct: Schema.String,
});
export type StoredOwner = typeof StoredOwner.Type;

const asOwners = rows(StoredOwner);
const asCodes = rows(Schema.Struct({ code: Schema.String, wrong: Schema.Int }));

/** Whose account is that of the person who uses Loft, and the codes by which that is found out. */
export const makeOwners = Effect.fn("makeOwners")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const owner = sql`o.connection_id AS "connectionId", o.user_id AS "userId", o.name, o.direct`;
  return {
    all: asOwners(sql`SELECT ${owner} FROM plugin_chat.owners o`),
    of: (id: ConnectionId) =>
      Effect.map(
        asOwners(sql`SELECT ${owner} FROM plugin_chat.owners o WHERE o.connection_id = ${id}`),
        ([found]) => found,
      ),
    set: Effect.fn("Owners.set")(function* (id: ConnectionId, { userId, name }: Owner, direct: string) {
      yield* sql`DELETE FROM plugin_chat.link_codes WHERE connection_id = ${id}`;
      yield* sql`
        INSERT INTO plugin_chat.owners (connection_id, user_id, name, direct) VALUES (${id}, ${userId}, ${name}, ${direct})
        ON CONFLICT (connection_id) DO UPDATE
          SET user_id = excluded.user_id, name = excluded.name, direct = excluded.direct
      `;
    }),
    /** Where they are asked, once that is another chat than before. */
    setDirect: Effect.fn("Owners.setDirect")(function* (id: ConnectionId, userId: string, direct: string) {
      yield* sql`UPDATE plugin_chat.owners SET direct = ${direct} WHERE connection_id = ${id} AND user_id = ${userId}`;
    }),
    remove: Effect.fn("Owners.remove")(function* (id: ConnectionId) {
      yield* sql`DELETE FROM plugin_chat.owners WHERE connection_id = ${id}`;
    }),
    setCode: Effect.fn("Owners.setCode")(function* (id: ConnectionId, code: string, expiresAt: number) {
      const until = timeOf(expiresAt);
      yield* sql`
        INSERT INTO plugin_chat.link_codes (connection_id, code, expires_at) VALUES (${id}, ${code}, ${until})
        ON CONFLICT (connection_id) DO UPDATE SET code = excluded.code, expires_at = excluded.expires_at, wrong = 0
      `;
    }),
    /** That there is now, and stays as it is until the transaction ends. */
    lockCode: (id: ConnectionId) =>
      Effect.flatMap(now, (time) =>
        Effect.map(
          sql`
            SELECT code, wrong FROM plugin_chat.link_codes WHERE connection_id = ${id} AND expires_at > ${time} FOR UPDATE
          `.pipe(asCodes),
          ([found]) => found,
        ),
      ),
    countWrong: Effect.fn("Owners.countWrong")(function* (id: ConnectionId) {
      yield* sql`UPDATE plugin_chat.link_codes SET wrong = wrong + 1 WHERE connection_id = ${id}`;
    }),
  };
});
