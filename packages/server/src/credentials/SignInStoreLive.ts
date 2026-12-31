import { rows } from "@loft/database/Store";
import { now } from "@loft/database/time";
import { McpServerName } from "@loft/domain/McpServer";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { SignInStore } from "./SignInStore.ts";
import type { SignInOf } from "./SignInStore.ts";

const asBegun = rows(Schema.Struct({ isFromShell: Schema.Boolean }));
const asTaken = rows(Schema.Struct({ mcpServer: Schema.NullOr(McpServerName), sealed: Schema.Uint8Array }));

export const makeSignInStore = Effect.fn("makeSignInStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const openOne = (of: SignInOf, stateHash: string) =>
    Effect.map(
      now,
      (time) => sql`
        state_hash = ${stateHash} AND mcp_server IS ${of === "Service" ? sql`NULL` : sql`NOT NULL`}
          AND created_at >= ${time} - interval '1 hour'
      `,
    );
  return SignInStore.of({
    add: Effect.fn("SignInStore.add")(function* ({ stateHash, holderHash, mcpServer, sealed, isFromShell }) {
      const time = yield* now;
      yield* sql`DELETE FROM sign_ins WHERE created_at < ${time} - interval '1 hour'`;
      yield* sql`
        INSERT INTO sign_ins (state_hash, browser_hash, mcp_server, sealed, is_from_shell, created_at)
        VALUES (${stateHash}, ${holderHash}, ${mcpServer}, ${sealed}, ${isFromShell}, ${time})
      `;
    }),
    ofOther: Effect.fn("SignInStore.ofOther")(function* (of, stateHash, holderHash) {
      const [found] = yield* sql`
        SELECT is_from_shell AS "isFromShell" FROM sign_ins
        WHERE ${yield* openOne(of, stateHash)} AND browser_hash <> ${holderHash}
      `.pipe(asBegun);
      return found;
    }),
    take: Effect.fn("SignInStore.take")(function* (of, stateHash, holderHash) {
      const [found] = yield* sql`
        DELETE FROM sign_ins WHERE ${yield* openOne(of, stateHash)} AND browser_hash = ${holderHash}
        RETURNING mcp_server AS "mcpServer", sealed
      `.pipe(asTaken);
      return found;
    }),
  });
});

export const SignInStoreLive = Layer.effect(SignInStore, makeSignInStore());
