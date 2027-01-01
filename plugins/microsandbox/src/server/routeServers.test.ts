/* oxlint-disable effecttsgo/unstable-api-usage -- Exercise the cluster RPC wire codecs. */
import { expect, it } from "@effect/vitest";
import { DatabaseAway } from "@loft/database/Store";
import { ProgramHost } from "@loft/plugin/server/Programs";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as TestRunner from "effect/cluster/TestRunner";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { PersistenceError } from "effect/cluster/ClusterError";
import * as Rpc from "effect/rpc/Rpc";
import { RpcClientDefect, RpcClientError } from "effect/rpc/RpcClientError";

import { Disconnected, installFailed, refusal, Routes, routeServers } from "./routeServers.ts";
import { Servers } from "./Servers.ts";

it.effect("retains local causes without sending them in sandbox RPC exits", () =>
  Effect.gen(function* () {
    const confidential = "private payload sentinel";
    const runner = new PersistenceError({ cause: confidential });
    const socket = new RpcClientError({ reason: new RpcClientDefect({ message: confidential, cause: runner }) });
    const cases = [
      ["list", Disconnected.lost(socket), socket],
      ["invite", yield* Effect.flip(refusal(runner)), runner],
      ["install", yield* Effect.flip(installFailed(runner)), runner],
    ] as const;

    for (const [tag, problem, cause] of cases) {
      expect(problem.cause).toBe(cause);
      const method = yield* Effect.fromNullishOr(Routes.protocol.requests.get(tag));
      const encode = Schema.encodeEffect(Schema.toCodecJson(Rpc.exitSchema(method)));
      const encoded = yield* encode(Exit.fail(problem));
      const wire = JSON.stringify(encoded);
      expect(wire).toContain(problem.detail);
      expect(wire).not.toContain(confidential);
    }
  }),
);

it.live("resumes watching sandbox servers when the database returns", () =>
  Effect.gen(function* () {
    const changes = yield* PubSub.sliding<void>({ capacity: 1, replay: 1 });
    const seen = yield* Deferred.make<void>();
    const recovered = yield* Deferred.make<void>();

    let reads = 0;
    const snapshot = Effect.gen(function* () {
      reads++;
      if (reads === 2) {
        return yield* new DatabaseAway({ cause: "private payload sentinel" });
      }
      yield* Deferred.succeed(reads === 1 ? seen : recovered, undefined);
      return [];
    });

    const servers = yield* Servers.pipe(Effect.provide(Layer.mock(Servers, { uninvite: Effect.void })));

    yield* routeServers(
      { ...servers, list: snapshot },
      new Map(),
      changes,
      () => Effect.void,
      () => Effect.void,
    ).pipe(Effect.provideService(ProgramHost, { scope: yield* Effect.scope, registrations: Context.empty() }));

    yield* PubSub.publish(changes, undefined);
    yield* Deferred.await(seen);
    yield* PubSub.publish(changes, undefined);
    yield* Deferred.await(recovered);
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(TestRunner.layer, SecureRandom.layerWebCrypto))),
);
