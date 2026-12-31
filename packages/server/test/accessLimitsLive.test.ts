// @module-tag database
import { rows, uuid } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { TokenId } from "@loft/domain/Auth";
import { ACCESSES } from "@loft/domain/TurnedOff";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { AccessLimits } from "../src/auth/AccessLimits.ts";
import { AccessLimitsLive } from "../src/auth/AccessLimitsLive.ts";
import { encodeLimits } from "../src/auth/accesses.ts";
import { AccessGround, READS, accessLimitsContract } from "./support/contracts/accessLimits.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";

const asIds = rows(Schema.Struct({ id: TokenId }));

const Ground = Layer.effect(
  AccessGround,
  Effect.map(SqlClient.SqlClient, (sql) => ({
    access: (limits) =>
      Effect.gen(function* () {
        const time = yield* now;
        const name = crypto.randomUUID();
        const { id } = yield* (
          limits === null
            ? sql`INSERT INTO api_tokens (name, hash, created_at) VALUES (${name}, ${name}, ${time}) RETURNING id::text`
            : sql`
                INSERT INTO limited_tokens (name, hash, limits, created_at)
                VALUES (${name}, ${name}, ${yield* encodeLimits(limits)}::text::jsonb, ${time}) RETURNING id::text
              `
        ).pipe(asIds, inserted, query);
        return id;
      }).pipe(Effect.orDie),
    change: (id, limits) =>
      Effect.gen(function* () {
        yield* sql`UPDATE limited_tokens SET limits = ${yield* encodeLimits(limits)}::text::jsonb WHERE id = ${uuid(id)}`;
      }).pipe(Effect.orDie),
    remove: (id) => Effect.asVoid(query(sql`DELETE FROM limited_tokens WHERE id = ${uuid(id)}`)),
    turn: (id, _limits, isOff) =>
      Effect.asVoid(
        query(
          isOff
            ? sql`INSERT INTO turned_off (page, row) VALUES (${ACCESSES}, ${id})`
            : sql`DELETE FROM turned_off WHERE page = ${ACCESSES} AND row = ${id}`,
        ),
      ),
    end: Effect.fnUntraced(function* (id) {
      yield* query(sql`UPDATE limited_tokens SET expires_at = ${yield* now} WHERE id = ${uuid(id)}`);
      yield* query(sql`UPDATE api_tokens SET expires_at = ${yield* now} WHERE id = ${uuid(id)}`);
    }),
  })),
);
const Limits = Layer.provideMerge(Layer.merge(AccessLimitsLive, Ground), MigratedDatabase);

accessLimitsContract(Limits);

layer(Limits)("the tables of accesses", (it) => {
  it.effect("let one reach nothing whose limits cannot be read, and never all", () =>
    Effect.gen(function* () {
      const [ground, limits] = [yield* AccessGround, yield* AccessLimits];
      const [broken, whole] = [yield* ground.access(READS), yield* ground.access(READS)];
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE limited_tokens SET limits = '[{"level":"later"}]' WHERE id = ${uuid(broken)}`;
      expect(yield* limits.of([broken, whole])).toEqual([[], READS]);
    }),
  );
});
