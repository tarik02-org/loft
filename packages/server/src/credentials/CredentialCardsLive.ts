import { query } from "@loft/database/statements";
import { millisOf, rows, uuid } from "@loft/database/Store";
import { now } from "@loft/database/time";
import { CardId } from "@loft/domain/CredentialCard";
import { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { CredentialCards, ShownCredential } from "./CredentialCards.ts";

const Shown = Schema.Array(ShownCredential);
const encodeShown = Schema.encodeEffect(Schema.fromJsonString(Shown));
const asCards = rows(Schema.Struct({ id: CardId, shown: Shown }));
const asKept = rows(Schema.Struct({ threadId: ThreadId, shownAt: Schema.Finite, shown: Shown }));

export const CredentialCardsLive = Layer.effect(
  CredentialCards,
  Effect.map(SqlClient.SqlClient, (sql) => {
    const show: CredentialCards["Service"]["show"] = Effect.fn("CredentialCards.show")(function* (
      { threadId, callId },
      shown,
    ) {
      const json = yield* Effect.orDie(encodeShown(shown));
      yield* query(sql`
        INSERT INTO credential_cards (thread_id, call_id, shown, shown_at)
        VALUES (${uuid(threadId)}, ${callId}, ${json}::text::jsonb, ${yield* now}) ON CONFLICT DO NOTHING
      `);
    });

    const ofCall: CredentialCards["Service"]["ofCall"] = Effect.fn("CredentialCards.ofCall")(({ threadId, callId }) =>
      sql`
        SELECT id::text, shown FROM credential_cards
        WHERE thread_id = ${uuid(threadId)} AND (call_id = ${callId} OR starts_with(call_id, ${`${callId}/`}))
        ORDER BY shown_at, id
      `.pipe(
        asCards,
        query,
        Effect.map((cards) =>
          cards.map(({ id, shown }) => ({
            id,
            credentials: shown.map(({ identity: _identity, ...credential }) => credential),
          })),
        ),
      ),
    );

    const get = Effect.fn("CredentialCards.get")((id: CardId) =>
      sql`
        SELECT thread_id::text AS "threadId", ${millisOf(sql, "shown_at")} AS "shownAt", shown
        FROM credential_cards WHERE id = ${uuid(id)}
      `.pipe(
        asKept,
        query,
        Effect.map(([card]) => card),
      ),
    );

    return CredentialCards.of({ show, ofCall, get });
  }),
);
