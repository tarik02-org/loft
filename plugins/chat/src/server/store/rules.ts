import { rows } from "@loft/database/Store";
import { now } from "@loft/database/time";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { Known } from "../../ChatRpcs.ts";
import type { ConnectionId } from "../../contract/Chat.ts";
import { About, Rule, Says } from "../../rules.ts";

const asRules = rows(Rule);
const asKnown = rows(Known);
const encodeAbout = Schema.encodeEffect(Schema.fromJsonString(About));
const encodeSays = Schema.encodeEffect(Schema.fromJsonString(Says));
const MOST_KNOWN = 200;

/** What the person has said of places and people, and whom and what they can say something of. */
export const makeRules = Effect.fn("makeRules")(function* () {
  const sql = yield* SqlClient.SqlClient;
  return {
    of: (id: ConnectionId) =>
      sql`SELECT about, says FROM plugin_chat.rules WHERE connection_id = ${id} ORDER BY made_at`.pipe(asRules),
    /** One that says nothing goes. */
    set: Effect.fn("Rules.set")(function* (id: ConnectionId, rule: Rule) {
      const about = yield* Effect.orDie(encodeAbout(rule.about));
      if (Object.keys(rule.says).length === 0) {
        yield* sql`DELETE FROM plugin_chat.rules WHERE connection_id = ${id} AND about = ${about}::text::jsonb`;
        return;
      }
      const says = yield* Effect.orDie(encodeSays(rule.says));
      yield* sql`
        INSERT INTO plugin_chat.rules (connection_id, about, says, made_at)
        VALUES (${id}, ${about}::text::jsonb, ${says}::text::jsonb, ${yield* now})
        ON CONFLICT (connection_id, about) DO UPDATE SET says = excluded.says
      `;
    }),
    /** Those that wrote last come first. */
    known: (id: ConnectionId, scope: "recent" | "all" = "recent") =>
      sql`
        SELECT about, name, kind FROM plugin_chat.known WHERE connection_id = ${id} ORDER BY seen_at DESC LIMIT ${scope === "all" ? null : MOST_KNOWN}
      `.pipe(asKnown),
    /** A row is written only where something is new, or lists would be read again with each message. */
    know: Effect.fn("Rules.know")(function* (id: ConnectionId, { about, name, kind }: Known) {
      const time = yield* now;
      const json = yield* Effect.orDie(encodeAbout(about));
      yield* sql`
        INSERT INTO plugin_chat.known AS k (connection_id, about, name, kind, seen_at)
        VALUES (${id}, ${json}::text::jsonb, ${name}, ${kind}, ${time})
        ON CONFLICT (connection_id, about) DO UPDATE SET name = excluded.name, kind = excluded.kind, seen_at = excluded.seen_at
          WHERE (k.name, k.kind) IS DISTINCT FROM (excluded.name, excluded.kind)
            OR k.seen_at < ${time} - interval '1 day'
      `;
    }),
  };
});
