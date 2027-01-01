// @module-tag slow
// @module-tag database

import * as NodeServices from "@effect/platform-node/NodeServices";
import { fromPieces } from "@loft/domain/LivePiece";
import { ModelId } from "@loft/domain/Model";
import type { ThreadId } from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import { onlyIn } from "@loft/domain/Zones";
import { RunnerAddress } from "effect/cluster/RunnerAddress";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HashRing from "effect/HashRing";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { expect, it } from "@effect/vitest";

import { freePort } from "./support/localServer.ts";
import { localAs, WITH_LOCAL } from "./support/loft/local.ts";
import { LONGEST_START, makeSpawned } from "./support/loft/spawnedServer.ts";
import type { Process } from "./support/loft/spawnedServer.ts";
import { call, linesIn, make, untilMade } from "./support/plain.ts";

const idle = (server: Process, threadId: ThreadId) =>
  server.loft["threads.list"]().pipe(
    waitUntil(`thread ${threadId} to rest`, (rows) => rows.some((row) => row.id === threadId && row.state === "idle")),
  );

// B wins the single shard both on the first join and on its return.
/* oxlint-disable effecttsgo/unstable-api-usage -- Use Effect Cluster’s own shard assignment. */
const runnerPorts = Effect.gen(function* () {
  const ports = yield* Effect.forEach([0, 1], () => freePort);
  const runners = ports.map((port) => new RunnerAddress({ host: "127.0.0.1", port }));
  const ring = HashRing.make<RunnerAddress>();
  HashRing.addMany(ring, runners);
  const take = Effect.gen(function* () {
    const runner = yield* Effect.fromNullishOr(HashRing.getShards(ring, 1)?.[0]);
    HashRing.remove(ring, runner);
    return { LOFT_CLUSTER_PORT: String(runner.port) };
  });
  return { first: yield* take, second: yield* take };
});

/* oxlint-enable effecttsgo/unstable-api-usage */

// Only a real process death releases the owner's socket without running any finalizers.
it.live.skipIf(process.platform !== "linux")(
  "serves a thread through another node and takes over its unfinished work",
  () =>
    Effect.gen(function* () {
      const ports = yield* runnerPorts;
      const b = yield* makeSpawned({
        ...WITH_LOCAL,
        LOFT_DEMO: "true",
        LOFT_DEMO_PACE: "500",
        LOFT_HOST: "127.0.0.1",
        LOFT_ORIGIN: `http://127.0.0.1:${yield* freePort}`,
        ...ports.first,
      });

      const fs = yield* FileSystem.FileSystem;
      const key = { provider: "north", model: null };
      const broken = [{ ...key, reason: "auth", failures: 1, state: "auth_broken", until: null }];
      yield* fs.makeDirectory(`${b.dir}/data`);
      yield* fs.writeFileString(`${b.dir}/data/provider-health.json`, JSON.stringify(broken));
      yield* b.start;

      const zones = onlyIn(...(yield* b.loft["zones.list"]()).map(({ id }) => id));
      const local = yield* localAs(b.loft, { name: "studio", zones });
      const begin = Effect.fnUntraced(function* (server: Process, text: string) {
        return (yield* server.loft["threads.start"]({
          place: { parentId: null, environmentIds: [local.id] },
          model: ModelId.make("demo/echo"),
          effort: null,
          message: { text, attachmentIds: [] },
        })).id;
      });

      const holder = (id: ThreadId) =>
        b.onDatabase(
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            const [lease] = yield* sql<{ holder: string }>`SELECT holder FROM thread_leases WHERE thread_id = ${id}`;
            return (yield* Effect.fromNullishOr(lease)).holder;
          }),
        );

      const first = yield* begin(b, "= first");
      yield* idle(b, first);
      const owner = yield* holder(first);

      const a = yield* b.besideWith(ports.second);
      yield* a.start;
      expect(yield* a.loft["providers.health"]()).toEqual(broken);
      yield* a.loft["providers.resetHealth"](key);
      expect(yield* b.loft["providers.health"]()).toEqual([]);

      const threadId = yield* begin(a, "= second");
      yield* idle(a, threadId);
      expect(yield* holder(threadId)).toBe(owner);

      const send = yield* Effect.cached(
        b.loft["threads.send"]({ threadId, message: { text: `= ${"pears ".repeat(3000)}`, attachmentIds: [] } }),
      );
      yield* a.loft["threads.events"]({ threadId, after: null }).pipe(
        fromPieces,
        Stream.tap((event) => (event._tag === "State" ? send : Effect.void)),
        Stream.filter((event) => event._tag === "Live" && (event.live.partial?.text.length ?? 0) >= 100),
        Stream.runHead,
        Effect.flatMap(Effect.fromOption),
      );
      yield* a.loft["threads.stop"]({ threadId });
      yield* idle(a, threadId);
      const stopped = yield* a.items(threadId);
      expect(stopped.at(-1)?.content).toMatchObject({ _tag: "Assistant", stopped: true });

      yield* a.loft["threads.goOn"]({ threadId });
      yield* idle(a, threadId);
      const continued = yield* a.items(threadId);
      expect(continued.length).toBeGreaterThan(stopped.length);
      expect(continued.at(-1)?.content).toMatchObject({ _tag: "Assistant", error: null });

      const log = `${b.dir}/started`;
      const go = `${b.dir}/go`;
      const command = `echo begun >> ${log}; ${untilMade(go)}; echo finished`;
      const work = yield* begin(a, call("bash", { command, background: true }));
      yield* linesIn(log, 1);
      yield* idle(a, work);
      expect(yield* holder(work)).toBe(owner);

      yield* b.kill(null);
      yield* make(go);
      yield* a.health.pipe(waitUntil("the surviving node to serve again", (response) => response?.status === 200));
      expect(yield* a.loft["providers.health"]()).toEqual([]);
      const done = yield* a
        .items(work)
        .pipe(
          waitUntil(
            "the command to wake its agent",
            (items) =>
              items.some(({ content }) => content._tag === "Outcome") && items.at(-1)?.content._tag === "Assistant",
          ),
        );
      expect(done.filter(({ content }) => content._tag === "Outcome").map(({ content }) => content)).toMatchObject([
        { state: "done", text: expect.stringContaining("finished") },
      ]);
      expect(yield* linesIn(log, 1)).toBe(1);
      const successor = yield* holder(work);
      expect(successor).not.toBe(owner);

      const offset = b.log().length;
      yield* b.start;
      yield* Effect.sync(() => b.log().slice(offset)).pipe(
        waitUntil("B to own the server again", (output) => output.includes("Listening on")),
      );
      yield* a.health.pipe(waitUntil("A to forward to B again", (response) => response?.status === 200));
      const last = yield* begin(b, "= last");
      yield* idle(a, last);
      expect(yield* holder(last)).not.toBe(successor);
      expect((yield* b.items(last)).map(({ content }) => content)).toMatchObject([
        { _tag: "User" },
        { _tag: "Assistant", text: "last" },
      ]);
    }).pipe(Effect.provide(NodeServices.layer)),
  4 * LONGEST_START,
);
