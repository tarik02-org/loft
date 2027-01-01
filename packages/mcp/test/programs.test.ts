import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { connectProgram } from "../src/connect.ts";
import type { StartMcpProgram } from "../src/pipes.ts";
import { done } from "../src/testing/harness.ts";

const SERVER = `"${process.execPath}" "${new URL("../src/testing/program.ts", import.meta.url).pathname}"`;
/** As those are that were written before 2026: whatever comes before `initialize` ends it. */
const STRICT = String.raw`IFS= read -r first; case "$first" in *'"initialize"'*) ;; *) echo "Expected initialize" >&2; exit 1;; esac; { printf '%s\n' "$first"; cat; } | ${SERVER}`;

/** Has Bash run a server, and counts how often. */
const programs = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  let started = 0;
  const start =
    (command: string): StartMcpProgram =>
    (output) =>
      Effect.gen(function* () {
        started += 1;
        const written = yield* Queue.unbounded<Uint8Array>();
        const handle = yield* spawner.spawn(ChildProcess.make("bash", ["-c", command]));
        yield* Stream.fromQueue(written).pipe(Stream.run(handle.stdin), Effect.ignore, Effect.forkScoped);
        const printed = yield* handle.stdout.pipe(
          Stream.runForEach((bytes) => Effect.sync(() => output(bytes))),
          Effect.ignore,
          Effect.forkScoped,
        );
        return {
          write: (bytes: Uint8Array) => Effect.asVoid(Queue.offer(written, bytes)),
          ended: Effect.gen(function* () {
            const exitCode = yield* handle.exitCode;
            yield* Fiber.await(printed);
            return `it ended with exit code ${exitCode}`;
          }).pipe(Effect.orDie),
        };
      }).pipe(Effect.orDie);
  return {
    connect: (command: string) => connectProgram({ name: "tides", start: start(command) }),
    count: () => started,
  };
});

layer(NodeServices.layer, { excludeTestServices: true, timeout: "1 minute" })("servers that are programs", (it) => {
  it.effect("speaks with one over its pipes, whatever else it prints", () =>
    Effect.gen(function* () {
      const { connect, count } = yield* programs;
      const connection = yield* connect(`TIDE=high ${SERVER}`);
      expect(connection.server).toMatchObject({ name: "Tides", version: "1.0.0", protocolVersion: "2026-07-28" });
      expect((yield* connection.tools).tools.map(({ name }) => name)).toEqual(["where", "wait", "quit"]);
      const { content } = done(yield* connection.callTool("where", {}));
      expect(content).toEqual([{ _tag: "Text", text: expect.stringContaining('"TIDE":"high"') }]);
      expect(count()).toBe(1);
    }),
  );

  it.effect("speaks in the way of 2025 with one that ends at any other first word", () =>
    Effect.gen(function* () {
      const { connect, count } = yield* programs;
      const connection = yield* connect(STRICT);
      expect(connection.server).toMatchObject({ name: "Tides", protocolVersion: "2025-11-25" });
      expect((yield* connection.tools).tools).toHaveLength(3);
      expect(count()).toBe(2);
    }),
  );

  it.effect("says of a call why there is no answer, and of the next one that nobody took it", () =>
    Effect.gen(function* () {
      const { connect } = yield* programs;
      const connection = yield* connect(SERVER);
      const detail = "it ended with exit code 3";
      expect(yield* Effect.flip(connection.callTool("quit", {}))).toMatchObject({ reason: { _tag: "Closed" }, detail });
      expect(yield* Effect.flip(connection.callTool("where", {}))).toMatchObject({ reason: { _tag: "Ended" }, detail });
    }),
  );

  it.effect("says why it does not begin", () =>
    Effect.gen(function* () {
      const { connect } = yield* programs;
      expect(yield* Effect.flip(connect("exit 7"))).toMatchObject({
        _tag: "McpUnreachable",
        reason: { _tag: "Closed" },
        detail: "it ended with exit code 7",
      });
    }),
  );

  it.effect("takes no answer that never ends", () =>
    Effect.gen(function* () {
      const { connect } = yield* programs;
      expect(yield* Effect.flip(connect("head -c 40000000 /dev/zero; cat"))).toMatchObject({
        _tag: "McpProtocolBroken",
        reason: "TooLarge",
      });
    }),
  );
});
