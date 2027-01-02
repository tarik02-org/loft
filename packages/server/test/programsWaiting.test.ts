// @module-tag database
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as SqlClient from "effect/sql/SqlClient";

import { Auth } from "../src/auth/Auth.ts";
import { ProgramSignIns } from "../src/auth/ProgramSignIns.ts";
import { ProgramSignInsLive } from "../src/auth/ProgramSignInsLive.ts";
import { SecretsHere } from "./support/kits/credentialsHere.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";

const ORIGIN = "https://loft.example.com";
const BACK = "https://program.example/callback?of=loft";

const refusedAs = (error: string) => ({ _tag: "TokenRefused", error });
const DEVICE = "urn:ietf:params:oauth:grant-type:device_code";
const Programs = ProgramSignInsLive.pipe(
  Layer.provide([Layer.mock(Auth, { isOwnComputer: false }), SecretsHere]),
  Layer.provideMerge(MigratedDatabase),
  Layer.provideMerge(NodeCrypto.layer),
);
/** They go by the time of the database, which nobody can turn. */
const pass = (time: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`
      UPDATE waiting_programs SET until = until - ${time}::interval, heard_at = heard_at - ${time}::interval
    `,
  );

layer(Programs)("a program that waits where no browser is", (it) => {
  const beginning = Effect.gen(function* () {
    const programs = yield* ProgramSignIns;
    const clientId = yield* Effect.flatMap(
      programs.register({ name: "loft on harbour", redirectUris: [BACK] }),
      Effect.fromNullishOr,
    );
    const waits = yield* Effect.flatMap(
      programs.wait({ clientId, resource: `${ORIGIN}/api/cli` }, ORIGIN),
      Effect.fromNullishOr,
    );
    const asks = programs.exchange(
      new URLSearchParams({
        grant_type: DEVICE,
        device_code: Redacted.value(waits.secret),
        client_id: clientId,
      }),
    );
    return { programs, clientId, waits, asks };
  });

  it.effect("is shown with the code that it shows, until somebody refuses it", () =>
    Effect.gen(function* () {
      const { programs, waits, asks } = yield* beginning;
      expect(waits.code).toMatch(/^[A-Z2-7]{4}-[A-Z2-7]{4}$/);
      expect(yield* programs.waiting).toEqual([{ code: waits.code, name: "loft on harbour" }]);
      expect(yield* asks).toMatchObject(refusedAs("authorization_pending"));
      yield* programs.refuse(waits.code);
      expect(yield* programs.waiting).toEqual([]);
      expect(yield* asks).toMatchObject(refusedAs("access_denied"));
      const late = yield* Effect.flip(programs.letIn({ code: waits.code, name: "Mine" }));
      expect(late.detail).toContain("no longer waiting");
    }),
  );

  it.effect("has gone when it asks no more, and after ten minutes in any case", () =>
    Effect.gen(function* () {
      const silent = yield* beginning;
      yield* pass("16 seconds");
      expect(yield* silent.programs.waiting).toEqual([]);

      const { programs, asks } = yield* beginning;
      const asking = Effect.andThen(pass("10 seconds"), asks);
      for (let asked = 0; asked < 59; asked += 1) {
        expect(yield* asking).toMatchObject(refusedAs("authorization_pending"));
      }
      expect(yield* programs.waiting).toHaveLength(1);
      yield* pass("10 seconds");
      expect(yield* programs.waiting).toEqual([]);
    }),
  );

  it.effect("waits for nothing but what the program loft is for, and not beside too many others", () =>
    Effect.gen(function* () {
      const { programs, clientId } = yield* beginning;
      expect(yield* programs.wait({ clientId, resource: `${ORIGIN}/mcp` }, ORIGIN)).toBeUndefined();
      expect(yield* programs.wait({ clientId: "nobody", resource: `${ORIGIN}/api/cli` }, ORIGIN)).toBeUndefined();
      const all = yield* Effect.replicateEffect(programs.wait({ clientId, resource: `${ORIGIN}/api/cli` }, ORIGIN), 30);
      expect(all.filter((one) => one !== undefined)).toHaveLength(19);
    }),
  );
});
