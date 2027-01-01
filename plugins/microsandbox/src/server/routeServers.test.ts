/* oxlint-disable effecttsgo/unstable-api-usage -- Exercise the cluster RPC wire codecs. */
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { PersistenceError } from "effect/cluster/ClusterError";
import * as Rpc from "effect/rpc/Rpc";
import { RpcClientDefect, RpcClientError } from "effect/rpc/RpcClientError";

import { Disconnected, installFailed, refusal, Routes } from "./routeServers.ts";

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
