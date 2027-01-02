import { rows, uuid } from "@loft/database/Store";
import { now } from "@loft/database/time";
import { inserted } from "@loft/database/statements";
import { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { asIds } from "./columns.ts";
import { TieId } from "./ties.ts";

/** That a place was handed on from one thread to another. */
const Move = Schema.Struct({
  id: Schema.String,
  tieId: TieId,
  fromId: ThreadId,
  toId: ThreadId,
});
type Move = typeof Move.Type;
export interface NewMove extends Omit<Move, "id"> {
  /** What the thread called the place, and the message that it went with. */
  readonly name: string;
  readonly message: string;
  /** Not where only what one message of a channel is about went, and the channel stayed. */
  readonly isWhole: boolean;
}

const asNamed = rows(Schema.Struct({ name: Schema.String, called: Schema.String, tieId: TieId }));
const asMoves = rows(Move);

/** Which places were handed on, from which thread to which. */
export const makeMoves = Effect.fn("makeMoves")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const moves = sql`
    SELECT m.id::text, m.tie_id::text AS "tieId", m.from_id::text AS "fromId", m.to_id::text AS "toId"
    FROM plugin_chat.moves m
  `;

  return {
    /** Once for each call of an agent. */
    add: Effect.fn("Moves.add")(function* (key: string, { tieId, fromId, toId, name, message, isWhole }: NewMove) {
      const { id } = yield* sql`
        INSERT INTO plugin_chat.moves (key, name, message_id, is_whole, tie_id, from_id, to_id, made_at)
        VALUES (${key}, ${name}, ${message}, ${isWhole}, ${tieId}, ${fromId}, ${toId}, ${yield* now})
        RETURNING id::text
      `.pipe(asIds, inserted);
      return id;
    }),
    /** Whether a message has brought its place to another thread already. */
    hasMoved: (message: string) =>
      Effect.map(sql`SELECT 1 FROM plugin_chat.moves WHERE message_id = ${message}`, (found) => found.length > 0),
    /** What a thread has called the places that its agent has handed on. */
    namesFrom: (id: ThreadId) =>
      asNamed(sql`
        SELECT DISTINCT ON (m.name) m.name, coalesce(t.called, m.name) AS called, m.tie_id::text AS "tieId"
        FROM plugin_chat.moves m JOIN plugin_chat.ties t ON t.id = m.tie_id
        WHERE m.from_id = ${uuid(id)} AND m.is_whole ORDER BY m.name, m.made_at DESC
      `),
    /** Whether the agent of a thread has handed on what it called so, and knows that. */
    hasHandedOn: (id: ThreadId, name: string) =>
      Effect.map(
        sql`SELECT 1 FROM plugin_chat.moves WHERE from_id = ${id} AND name = ${name} AND is_whole AND NOT is_back LIMIT 1`,
        (found) => found.length > 0,
      ),
    get: (id: string) => Effect.map(asMoves(sql`${moves} WHERE m.id = ${uuid(id)}`), ([found]) => found),
    by: (key: string) => Effect.map(asMoves(sql`${moves} WHERE m.key = ${key}`), ([found]) => found),
    /** Whether the place still goes where it went then, and nobody has handed it on since. */
    isLast: (id: string) =>
      Effect.map(
        sql`
          SELECT m.id::text FROM plugin_chat.moves m JOIN plugin_chat.ties t ON t.id = m.tie_id
          WHERE m.id = ${uuid(id)} AND NOT m.is_back AND t.thread_id = m.to_id AND NOT EXISTS (
            SELECT 1 FROM plugin_chat.moves later WHERE later.tie_id = m.tie_id AND later.made_at > m.made_at
          )
        `.pipe(asIds),
        (found) => found.length > 0,
      ),
    setBack: Effect.fn("Moves.setBack")(function* (id: string) {
      yield* sql`UPDATE plugin_chat.moves SET is_back = true WHERE id = ${uuid(id)}`;
    }),
  };
});
